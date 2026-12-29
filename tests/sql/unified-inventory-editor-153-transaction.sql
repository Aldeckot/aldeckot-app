-- Salva múltiplos campos e limpeza com um único ID; falha posterior não altera dados.
begin;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $test$
declare
  category_id uuid;
  item public.inventory_items%rowtype;
  edited public.inventory_items%rowtype;
  request_id uuid := gen_random_uuid();
  response jsonb;
  failed boolean := false;
  payload jsonb;
begin
  select id into category_id from public.module_tables
    where module='inventory' and name='MONITORES' limit 1;
  insert into public.inventory_items(table_id,equipment,model,tag,sector,location,
    status,situation,cleaning_type,notes)
    values(category_id,'Monitor edição unificada','Modelo fictício',
      gen_random_uuid()::text,'Doca','Sala 01','Ativo','Normal','Não realizada','Antes')
    returning * into item;
  payload := jsonb_build_object('equipment',item.equipment,'model',item.model,
    'brand',item.brand,'serial',item.serial,'tag',item.tag,
    'sector','Informática','location','Sala CPD','status','Reserva',
    'situation','Normal','cleaning_type','Preventiva','notes','Depois',
    'branch_id',null);
  response := public.save_inventory_edit_unified(category_id,item.id,payload,
    item.updated_at,'Edição conjunta fictícia',
    jsonb_build_object('type','Preventiva','performedOn',current_date,
      'observations','Limpeza na mesma operação'),null,null,request_id);
  select * into edited from public.inventory_items where id=item.id;
  if edited.status<>'Reserva' or edited.sector<>'Informática'
    or edited.location<>'Sala CPD' or edited.cleaning_type<>'Preventiva'
    or edited.notes<>'Depois' or response->>'operationId'<>request_id::text then
    raise exception 'Campos e limpeza não foram gravados em uma operação.';
  end if;
  if not exists(select 1 from public.equipment_events
    where source_event_key='atomic-save:'||request_id::text
      and metadata->'previous'->>'status'='Ativo'
      and metadata->'next'->>'status'='Reserva'
      and metadata->>'operationId'=request_id::text) then
    raise exception 'Evento raiz sem valores anteriores, novos ou correlação.';
  end if;
  response := public.save_inventory_edit_unified(category_id,item.id,payload,
    item.updated_at,'Edição conjunta fictícia',
    jsonb_build_object('type','Preventiva','performedOn',current_date,
      'observations','Limpeza na mesma operação'),null,null,request_id);
  if response->>'alreadyApplied'<>'true' then
    raise exception 'Repetição da requisição não foi idempotente.';
  end if;
  begin
    perform public.save_inventory_edit_unified(category_id,item.id,
      payload||jsonb_build_object('notes','Não salvar'),
      item.updated_at-interval '1 second',
      'Edição concorrente fictícia',null,null,null,gen_random_uuid());
  exception when others then failed := true;
  end;
  if not failed or (select notes from public.inventory_items where id=item.id)<>'Depois' then
    raise exception 'Falha por versão desatualizada alterou o registro.';
  end if;
end
$test$;
rollback;
