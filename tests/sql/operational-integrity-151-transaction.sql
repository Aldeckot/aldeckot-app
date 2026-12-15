-- Executar após as migrações 148–151. Todos os dados de ensaio são revertidos.
begin;
do $setup$
declare actor uuid; inventory_table uuid; flux_table uuid; item_id uuid;
  ticket_id uuid; unique_tag text := 'OP' || left(replace(gen_random_uuid()::text,'-',''),12);
begin
  select id into strict actor from public.profiles
    where role='admin' and status='active' order by id limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  insert into public.module_tables(module,name)
    values('inventory','Ensaio integridade '||left(gen_random_uuid()::text,8))
    returning id into inventory_table;
  insert into public.module_tables(module,name)
    values('flux','Ensaio integridade '||left(gen_random_uuid()::text,8))
    returning id into flux_table;
  insert into public.inventory_items(table_id,equipment,model,tag,serial,
    sector,location,status) values(inventory_table,'Notebook fictício',
    'Modelo local',unique_tag,'SER-'||unique_tag,'Bancada','Oficina','Manutenção')
    returning id into item_id;
  select id into strict ticket_id from public.control_items
    where inventory_item_id=item_id order by created_at desc limit 1;
  perform set_config('aldeckot.test_integrity_item',item_id::text,true);
  perform set_config('aldeckot.test_integrity_ticket',ticket_id::text,true);
  perform set_config('aldeckot.test_integrity_flux_table',flux_table::text,true);
end;
$setup$;

set local role authenticated;
do $test$
declare
  item_id uuid := current_setting('aldeckot.test_integrity_item')::uuid;
  ticket_id uuid := current_setting('aldeckot.test_integrity_ticket')::uuid;
  flux_table uuid := current_setting('aldeckot.test_integrity_flux_table')::uuid;
  episode uuid;
  item public.inventory_items%rowtype;
  send public.flux_items%rowtype;
  receipt public.flux_items%rowtype;
  pending jsonb;
  timeline jsonb;
  request_id uuid := gen_random_uuid();
  cleaning_request uuid := gen_random_uuid();
  rejected boolean;
begin
  select id into strict episode from public.control_cases
    where control_item_id=ticket_id and ticket_state='Em manutenção';
  rejected:=false;
  begin
    update public.inventory_items set status='Ativo' where id=item_id;
  exception when others then rejected:=true;
  end;
  assert rejected,'Ativação direta com chamado aberto foi aceita';

  select * into item from public.inventory_items where id=item_id;
  perform public.save_inventory_item_atomic(item.table_id,item_id,
    jsonb_build_object('equipment',item.equipment,'model',item.model,
      'brand','Marca teste','serial',item.serial,'tag',item.tag,
      'sector',item.sector,'location',item.location,'status','Manutenção',
      'situation','Normal','cleaning_type','Não realizada',
      'notes','Diagnóstico em andamento'),item.updated_at,
    'Edição operacional de ensaio',null,gen_random_uuid());
  assert (select notes from public.inventory_items where id=item_id)
    ='Diagnóstico em andamento','Edição transacional falhou';
  select * into item from public.inventory_items where id=item_id;
  rejected:=false;
  begin
    perform public.save_inventory_item_atomic(item.table_id,item_id,
      jsonb_build_object('equipment',item.equipment,'model',item.model,
        'brand',item.brand,'serial',item.serial,'tag',item.tag,
        'sector',item.sector,'location',item.location,'status',item.status,
        'situation',item.situation,'notes','Não deve persistir'),
      item.updated_at - interval '1 day','Edição obsoleta',null,gen_random_uuid());
  exception when others then rejected:=true;
  end;
  assert rejected and (select notes from public.inventory_items where id=item_id)
    ='Diagnóstico em andamento','Falha concorrente deixou alteração parcial';
  perform public.save_inventory_item_atomic(item.table_id,item_id,
    jsonb_build_object('equipment',item.equipment,'model',item.model,
      'brand',item.brand,'serial',item.serial,'tag',item.tag,
      'sector',item.sector,'location',item.location,'status',item.status,
      'situation',item.situation,'notes','Limpeza e diagnóstico reunidos'),
    item.updated_at,'Edição e limpeza no mesmo salvamento',
    jsonb_build_object('type','Regular','performedOn',current_date,
      'observations','Higienização fictícia de ensaio'),cleaning_request);
  assert (select notes from public.inventory_items where id=item_id)
    ='Limpeza e diagnóstico reunidos'
    and exists(select 1 from public.equipment_events
      where id=md5(cleaning_request::text||':cleaning')::uuid),
    'Limpeza não foi salva junto com a edição';

  insert into public.flux_items(table_id,movement,equipment,model,brand,
    serial,tag,sender_company,destination_company,sender_responsible,
    send_date,shipping_type,reason,status,source_module,source_record_id,
    inventory_item_id,notes)
  values(flux_table,'Envio',item.equipment,item.model,'Marca teste',item.serial,
    item.tag,'Filial','Matriz','Responsável teste',current_date,
    'Transporte Interno','Manutenção','Pendente','inventory',item_id,
    item_id,'Envio fictício para ensaio') returning * into send;
  assert public.flux_maintenance_timeline(send.id)->0->>'caseId'=episode::text,
    'Envio não associado ao chamado correto';
  select * into send from public.flux_confirm_operation(send.id,send.updated_at,
    gen_random_uuid(),'Em Trânsito',null,null);
  select * into send from public.flux_confirm_operation(send.id,send.updated_at,
    gen_random_uuid(),'Entregue',now(),'Recebedor de ensaio');
  pending:=public.inventory_operational_pending(item_id);
  assert jsonb_array_length(pending->'cases')=1
    and jsonb_array_length(pending->'flux')=1,
    'As duas pendências não foram apresentadas';
  rejected:=false;
  begin
    update public.inventory_items set status='Reserva' where id=item_id;
  exception when others then rejected:=true;
  end;
  assert rejected,'Reserva com saída sem retorno foi aceita';

  perform public.resolve_control_case(episode,
    '{"finalDiagnosis":"Falha fictícia confirmada", "solution":"Peça fictícia substituída", "tests":"Teste funcional aprovado", "failureCategory":"Outro", "finalCondition":"Ativo", "observations":"Ensaio reversível"}'::jsonb,
    gen_random_uuid());
  rejected:=false;
  begin
    perform public.close_control_case_operational(episode,'Conclusão de ensaio',
      request_id,'{}'::uuid[],null,'Ativo','Sala de teste','Setor de teste',
      'Equipamento liberado após validação');
  exception when others then rejected:=true;
  end;
  assert rejected,'Encerramento com retorno pendente foi aceito';
  assert (select ticket_state from public.control_cases where id=episode)
    ='Resolvido','Bloqueio persistiu fechamento parcial';

  select * into receipt from public.flux_register_return(send.id,flux_table,
    send.updated_at,gen_random_uuid(),now(),'Recebedor de ensaio',
    'Matriz','Filial','Retorno físico confirmado no ensaio',
    'Manutenção','Transporte Interno','Recebido para conclusão técnica');
  assert receipt.return_of=send.id,'Retorno não vinculou o envio';
  assert (select status from public.inventory_items where id=item_id)
    ='Manutenção','Retorno concluiu manutenção indevidamente';
  assert jsonb_array_length(public.control_case_operational_pending(episode))=0,
    'Retorno não eliminou a pendência logística';

  perform public.close_control_case_operational(episode,'Conclusão de ensaio',
    request_id,'{}'::uuid[],null,'Ativo','Sala de teste','Setor de teste',
    'Equipamento liberado após validação');
  assert (select status from public.inventory_items where id=item_id)='Ativo',
    'Inventário não sincronizado';
  assert (select status from public.control_items where id=ticket_id)
    ='Manutenção concluída','Controle TI não sincronizado';
  assert (select ticket_state from public.control_cases where id=episode)
    ='Concluído','Chamado não encerrado';
  timeline:=public.flux_maintenance_timeline(send.id);
  assert timeline->2->>'finalStatus'='Ativo'
    and timeline->2->>'returnConfirmed'='true',
    'Linha do tempo do Flux não reflete conclusão e retorno';
  assert exists(select 1 from public.equipment_events
    where metadata->>'caseId'=episode::text
      and metadata->>'destinationReason'='Equipamento liberado após validação'),
    'Histórico intermodular incompleto';
end;
$test$;
reset role;
rollback;
