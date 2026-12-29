-- O editor genérico do Controle TI grava campos, histórico e atividade juntos.
-- Encerramento de manutenção e verificação continuam nas RPCs operacionais próprias.
begin;
create function public.save_control_item_atomic(
  p_table_id uuid,p_item_id uuid,p_values jsonb,p_expected_updated_at timestamptz,
  p_log_message text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare
  previous public.control_items%rowtype;
  proposed public.control_items%rowtype;
  saved public.control_items%rowtype;
  event_row public.equipment_events%rowtype;
  request_hash text;
begin
  if auth.uid() is null or not app.has_active_account() or
    p_table_id is null or p_request_id is null or
    jsonb_typeof(p_values) is distinct from 'object' or
    char_length(btrim(coalesce(p_log_message,''))) not between 1 and 500 then
    raise exception 'Dados da edição do Controle TI incompletos.';
  end if;
  request_hash:=md5(concat_ws('|',p_table_id,p_item_id,p_values::text,
    p_expected_updated_at,p_log_message));
  perform pg_advisory_xact_lock(91540,hashtext(p_request_id::text));
  select * into event_row from public.equipment_events
    where source_module='control' and source_event_key='atomic-edit:'||p_request_id::text;
  if event_row.id is not null then
    if event_row.actor_id is distinct from auth.uid() or
      event_row.metadata->>'requestHash' is distinct from request_hash then
      raise exception 'Identificador de edição reutilizado com outros dados.';
    end if;
    select * into saved from public.control_items where id=event_row.source_id;
    return jsonb_build_object('item',to_jsonb(saved),'alreadyApplied',true);
  end if;
  if not coalesce(app.can_manage_module_table(p_table_id,'control',
    case when p_item_id is null then 'create' else 'update' end),false) then
    raise exception 'Sem permissão para salvar este registro do Controle TI.';
  end if;
  if p_item_id is not null then
    select * into previous from public.control_items
      where id=p_item_id and table_id=p_table_id for update;
    if previous.id is null or p_expected_updated_at is null or
      previous.updated_at is distinct from p_expected_updated_at then
      raise exception 'O registro mudou desde a abertura. Reabra e confira antes de salvar.';
    end if;
  end if;
  proposed:=jsonb_populate_record(previous,p_values);
  if p_item_id is null then
    insert into public.control_items(table_id,equipment,model,brand,serial,tag,
      sector,entry_date,exit_date,status,cleaning_type,notes,position,
      inventory_item_id,management_record_id,supply_unit_id,
      operational_status,operational_situation)
    values(p_table_id,proposed.equipment,proposed.model,coalesce(proposed.brand,''),
      coalesce(proposed.serial,''),coalesce(proposed.tag,''),coalesce(proposed.sector,''),
      proposed.entry_date,proposed.exit_date,proposed.status,
      coalesce(proposed.cleaning_type,'Não realizada'),coalesce(proposed.notes,''),0,
      proposed.inventory_item_id,proposed.management_record_id,proposed.supply_unit_id,
      proposed.operational_status,proposed.operational_situation)
      returning * into saved;
  else
    update public.control_items set equipment=proposed.equipment,model=proposed.model,
      brand=proposed.brand,serial=proposed.serial,tag=proposed.tag,
      sector=proposed.sector,entry_date=proposed.entry_date,
      exit_date=proposed.exit_date,status=proposed.status,
      cleaning_type=proposed.cleaning_type,notes=proposed.notes,
      inventory_item_id=proposed.inventory_item_id,
      management_record_id=proposed.management_record_id,
      supply_unit_id=proposed.supply_unit_id,
      operational_status=proposed.operational_status,
      operational_situation=proposed.operational_situation
      where id=p_item_id returning * into saved;
  end if;
  insert into public.equipment_events(source_module,source_event_key,source_id,
    inventory_item_id,action,affected_modules,metadata,actor_id)
    values('control','atomic-edit:'||p_request_id::text,saved.id,
      saved.inventory_item_id,case when p_item_id is null then 'Equipamento cadastrado'
        else 'Equipamento atualizado' end,
      '["control","inventory","management"]'::jsonb,
      jsonb_build_object('requestHash',request_hash,'operationId',p_request_id,
        'previous',case when p_item_id is null then null else
          to_jsonb(previous)-'owner_id'-'created_at'-'updated_at' end,
        'next',to_jsonb(saved)-'owner_id'-'created_at'-'updated_at'),auth.uid())
      returning * into event_row;
  insert into public.control_item_logs(control_item_id,action,message,event_id)
    values(saved.id,case when p_item_id is null then 'create' else 'update' end,
      btrim(p_log_message),event_row.id);
  insert into public.sync_events(module,operation,details,event_id)
    values('control',case when p_item_id is null then 'create' else 'update' end,
      jsonb_build_object('itemId',saved.id,'tableId',p_table_id,
        'equipment',saved.equipment,'tag',saved.tag,'status',saved.status,
        'description',p_log_message,'operationId',p_request_id,
        'targetUrl','control.html?table='||p_table_id||'&item='||saved.id),event_row.id);
  return jsonb_build_object('item',to_jsonb(saved),'alreadyApplied',false,
    'operationId',p_request_id);
end; $$;
revoke all on function public.save_control_item_atomic(
  uuid,uuid,jsonb,timestamptz,text,uuid) from public,anon;
grant execute on function public.save_control_item_atomic(
  uuid,uuid,jsonb,timestamptz,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
