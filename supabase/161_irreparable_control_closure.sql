-- A baixa irreparável não equivale a reparo nem a retorno físico.
begin;

alter table public.control_case_resolutions
  drop constraint if exists control_case_resolutions_final_condition_check;
alter table public.control_case_resolutions
  add constraint control_case_resolutions_final_condition_check
  check (final_condition in ('Ativo','Reserva','Não se aplica','Sem possibilidade de reparo'));
alter table public.control_cases add column if not exists closure_outcome text;

create or replace function public.resolve_control_case(
  p_case_id uuid,p_payload jsonb,p_request_id uuid
) returns jsonb language plpgsql security definer
set search_path=public,app,pg_temp as $$
declare
  c public.control_cases%rowtype;
  prior public.control_case_resolutions%rowtype;
  diagnosis text:=btrim(coalesce(p_payload->>'finalDiagnosis',''));
  solution_text text:=btrim(coalesce(p_payload->>'solution',''));
  tests_text text:=btrim(coalesce(p_payload->>'tests',''));
  condition_text text:=btrim(coalesce(p_payload->>'finalCondition',''));
  category_text text:=btrim(coalesce(p_payload->>'failureCategory',''));
  notes text:=btrim(coalesce(p_payload->>'observations',''));
  transition_result jsonb;
  resolution_id uuid;
begin
  if auth.uid() is null or not app.has_active_account()
    or p_case_id is null or p_request_id is null
    or jsonb_typeof(p_payload) is distinct from 'object'
    or char_length(diagnosis) not between 3 and 2000
    or char_length(solution_text) not between 3 and 2000
    or char_length(tests_text) not between 3 and 2000
    or char_length(notes)>2000
    or condition_text not in ('Ativo','Reserva','Não se aplica','Sem possibilidade de reparo')
    or category_text not in ('Alimentação elétrica','Conectividade / rede',
      'Armazenamento','Memória / desempenho','Vídeo / tela','Periféricos',
      'Sistema / software','Refrigeração','Mecânica / estrutura','Outro') then
    raise exception 'Informe diagnóstico final, solução, testes, categoria, condição final e os limites válidos.';
  end if;
  select * into c from public.control_cases where id=p_case_id for update;
  if not found then raise exception 'Chamado não encontrado.'; end if;
  if c.table_id is null or not coalesce(
    app.can_manage_module_table(c.table_id,'control','update'),false) then
    raise exception 'Sem permissão para resolver este chamado.';
  end if;
  if c.source_module='inventory' and condition_text not in ('Ativo','Reserva','Sem possibilidade de reparo') then
    raise exception 'Para equipamento do Inventário, confirme Ativo, Reserva ou Sem possibilidade de reparo.';
  end if;
  select * into prior from public.control_case_resolutions where request_id=p_request_id;
  if found then
    if prior.case_id<>p_case_id or prior.final_diagnosis<>diagnosis
      or prior.solution<>solution_text or prior.tests<>tests_text
      or prior.final_condition<>condition_text or prior.observations<>notes
      or prior.failure_category<>category_text then
      raise exception 'Identificador de operação já usado com outros dados.';
    end if;
    return jsonb_build_object('id',prior.id,'caseId',p_case_id,
      'state','Resolvido','alreadyApplied',true);
  end if;
  if c.ticket_state in ('Resolvido','Concluído','Cancelado') then
    raise exception 'Chamado já resolvido ou encerrado; reabra manualmente antes de registrar nova resolução.';
  end if;
  insert into public.control_case_resolutions(case_id,request_id,final_diagnosis,
    solution,tests,final_condition,observations,failure_category,actor_id)
  values(p_case_id,p_request_id,diagnosis,solution_text,tests_text,
    condition_text,notes,category_text,auth.uid()) returning id into resolution_id;
  transition_result:=public.transition_control_case(p_case_id,'Resolvido',
    left('Resolução registrada. Diagnóstico: '||diagnosis||' · Solução: '||solution_text,2000),
    p_request_id);
  update public.control_cases set solution=solution_text where id=p_case_id;
  return jsonb_build_object('id',resolution_id,'caseId',p_case_id,
    'state','Resolvido','alreadyApplied',false,'eventId',transition_result->'eventId');
end;
$$;


create function public.close_control_case_irreparable(
  p_case_id uuid,p_reason text,p_request_id uuid,
  p_open_task_ids uuid[],p_decision text
) returns jsonb language plpgsql security definer
set search_path=public,app,pg_temp as $$
declare
  episode public.control_cases%rowtype;
  ticket public.control_items%rowtype;
  resolution public.control_case_resolutions%rowtype;
  item public.inventory_items%rowtype;
  computer public.module_records%rowtype;
  prior public.control_case_transitions%rowtype;
  event_id uuid;
  previous_status text;
  source_module_name text;
  source_id uuid;
  message_text text;
  closed jsonb;
begin
  if auth.uid() is null or not app.has_active_account() or
    p_case_id is null or p_request_id is null or
    char_length(btrim(coalesce(p_reason,''))) not between 5 and 2000 then
    raise exception 'Informe a justificativa de baixa (5 a 2000 caracteres).';
  end if;
  perform pg_advisory_xact_lock(hashtext('control-formal-close'),hashtext(p_case_id::text));
  select * into episode from public.control_cases where id=p_case_id for update;
  if episode.id is null or episode.control_item_id is null or episode.followup_kind<>'maintenance' then
    raise exception 'Chamado de manutenção não encontrado ou sem vínculo técnico.';
  end if;
  if not coalesce(app.can_manage_module_table(episode.table_id,'control','update'),false) then
    raise exception 'Sem permissão para concluir este chamado.';
  end if;
  select * into prior from public.control_case_transitions where request_id=p_request_id;
  if found then
    if prior.case_id<>p_case_id or prior.next_state<>'Concluído' or
      prior.reason<>btrim(p_reason) or episode.closure_outcome<>'Sem possibilidade de reparo' then
      raise exception 'Identificador de encerramento já utilizado com outros dados.';
    end if;
    return jsonb_build_object('caseId',p_case_id,'eventId',prior.event_id,
      'alreadyApplied',true,'equipmentStatus','Inativo');
  end if;
  if episode.ticket_state<>'Resolvido' then
    raise exception 'Registre diagnóstico, testes e condição irreparável antes do encerramento.';
  end if;
  select * into resolution from public.control_case_resolutions
    where case_id=p_case_id order by created_at desc,id desc limit 1;
  if resolution.id is null or resolution.final_condition<>'Sem possibilidade de reparo'
    or char_length(btrim(resolution.final_diagnosis))<3
    or char_length(btrim(resolution.tests))<3 then
    raise exception 'Diagnóstico, testes e condição irreparável devem estar confirmados.';
  end if;
  select * into ticket from public.control_items where id=episode.control_item_id for update;
  if ticket.inventory_item_id is not null and ticket.management_record_id is not null then
    raise exception 'Equipamento vinculado a duas origens; revise antes da baixa.';
  end if;
  if ticket.inventory_item_id is not null then
    select * into item from public.inventory_items where id=ticket.inventory_item_id for update;
    if item.id is null or not coalesce(app.can_manage_module_table(item.table_id,'inventory','update'),false) then
      raise exception 'Vínculo ou permissão do Inventário inválido.';
    end if;
    source_module_name:='inventory';
    source_id:=item.id;
    previous_status:=item.status;
  elsif ticket.management_record_id is not null then
    select * into computer from public.module_records where id=ticket.management_record_id for update;
    if computer.id is null or not coalesce(app.can_manage_module_table(computer.table_id,'management','update'),false) then
      raise exception 'Vínculo ou permissão da Gestão TI inválido.';
    end if;
    source_module_name:='management';
    source_id:=computer.id;
    previous_status:=computer.payload->>'status';
  else
    raise exception 'Sem origem operacional unívoca para baixar o equipamento.';
  end if;
  event_id:=gen_random_uuid();
  message_text:=left(format('Baixa irreparável no Controle TI. Chamado %s. Diagnóstico: %s. Motivo: %s.',
    p_case_id,resolution.final_diagnosis,btrim(p_reason)),500);
  perform set_config('app.operational_case_completion',p_case_id::text,true);
  insert into public.equipment_events(source_module,source_event_key,source_id,
    inventory_item_id,action,previous_status,new_status,previous_location,new_location,
    affected_modules,processing_result,metadata,actor_id,id)
    values('control','irreparable:'||p_request_id::text,ticket.id,item.id,
      'Baixa sem possibilidade de reparo',previous_status,'Inativo',
      coalesce(item.location,computer.payload->>'location'),
      coalesce(item.location,computer.payload->>'location'),
      jsonb_build_array('control',source_module_name,'flux'),
      jsonb_build_object('status','applied'),
      jsonb_build_object('caseId',p_case_id,'diagnosis',resolution.final_diagnosis,
        'tests',resolution.tests,'technicalObservations',resolution.observations,
        'reason',btrim(p_reason),'sourceModule',source_module_name,'sourceId',source_id,
        'fluxReturnPending',jsonb_array_length(app.control_pending_flux(p_case_id))>0),
      auth.uid(),event_id);
  if item.id is not null then
    update public.inventory_items set status='Inativo' where id=item.id;
    if app.inventory_tag_peripheral_type(item.tag) is not null then
      perform app.apply_inventory_peripheral_assignment(null,item.id,item.location,
        app.inventory_tag_peripheral_type(item.tag),item.tag,true);
    end if;
    insert into public.inventory_item_logs(inventory_item_id,action,message,event_id)
      values(item.id,'update',message_text,event_id);
  else
    update public.module_records set payload=
      jsonb_set(jsonb_set(
        jsonb_set(payload,'{status}',to_jsonb('Inativo'::text),true),
        '{lastActivity}',to_jsonb(message_text),true),
        '{logs}',coalesce(case when jsonb_typeof(payload->'logs')='array'
          then payload->'logs' end,'[]'::jsonb) ||
          jsonb_build_array(jsonb_build_object('id',gen_random_uuid()::text,
            'at',now(),'text',message_text,'sourceModule','control',
            'sourceId',ticket.id::text,'eventId',event_id::text)),true)
      where id=computer.id;
  end if;
  -- O gatilho legado traduz Descartado para Troca; a baixa já escreveu
  -- Inativo explicitamente e não deve reverter esse estado.
  perform set_config('app.flux_technical_sync','irreparable-control-close',true);
  update public.control_items set status='Descartado',
    notes=left(coalesce(notes,'')||E'\n'||message_text,2000)
    where id=ticket.id;
  insert into public.control_item_logs(control_item_id,action,message,event_id)
    values(ticket.id,'update',message_text,event_id);
  update public.control_cases set closure_outcome='Sem possibilidade de reparo'
    where id=p_case_id;
  closed:=public.close_control_case_with_tasks(p_case_id,btrim(p_reason),
    p_request_id,p_open_task_ids,p_decision);
  insert into public.equipment_event_effects(event_id,module,status,attempts,processed_at)
    values(event_id,'control','applied',1,now()),
      (event_id,source_module_name,'applied',1,now());
  insert into public.sync_events(module,operation,details,event_id)
    values('control','update',jsonb_build_object('itemId',ticket.id,
      'status','Descartado','description',message_text),event_id),
      (source_module_name,'update',jsonb_build_object('itemId',source_id,
      'status','Inativo','controlItemId',ticket.id,'description',message_text),event_id);
  perform set_config('app.flux_technical_sync','',true);
  perform set_config('app.operational_case_completion','',true);
  return closed||jsonb_build_object('equipmentStatus','Inativo',
    'completionEventId',event_id,'alreadyApplied',false);
end; $$;
revoke all on function public.close_control_case_irreparable(uuid,text,uuid,uuid[],text) from public,anon;
grant execute on function public.close_control_case_irreparable(uuid,text,uuid,uuid[],text) to authenticated;
notify pgrst,'reload schema';
commit;
