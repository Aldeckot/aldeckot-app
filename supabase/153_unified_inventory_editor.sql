-- Edição patrimonial, movimentação de PDV, limpeza e abertura de verificação
-- compartilham uma única transação e um identificador de operação.
begin;

create function public.save_inventory_edit_unified(
  p_table_id uuid,p_item_id uuid,p_values jsonb,p_expected_updated_at timestamptz,
  p_log_message text,p_cleaning jsonb,p_movement_reason text,
  p_verification_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare
  before_item public.inventory_items%rowtype;
  saved public.inventory_items%rowtype;
  root_event public.equipment_events%rowtype;
  ordinary jsonb;
  working_values jsonb;
  operation_hash text;
  move_pdv boolean := false;
  start_verification boolean := false;
  cleaning_id uuid;
  verification_id uuid;
begin
  if auth.uid() is null or not app.has_active_account() or
    p_table_id is null or p_request_id is null or
    jsonb_typeof(p_values) is distinct from 'object' or
    (p_cleaning is not null and jsonb_typeof(p_cleaning) is distinct from 'object') or
    char_length(btrim(coalesce(p_log_message,''))) not between 1 and 500 then
    raise exception 'Dados da edição incompletos.';
  end if;
  operation_hash := md5(concat_ws('|',p_table_id,p_item_id,p_values::text,
    p_expected_updated_at,p_log_message,coalesce(p_cleaning::text,''),
    coalesce(p_movement_reason,''),coalesce(p_verification_reason,'')));
  perform pg_advisory_xact_lock(91530,hashtext(p_request_id::text));
  select * into root_event from public.equipment_events e
    where (e.source_module='inventory' and
      e.source_event_key='atomic-save:'||p_request_id::text)
      or e.id=p_request_id order by e.created_at desc limit 1;
  if root_event.id is not null then
    if root_event.source_module<>'inventory' or
      root_event.actor_id is distinct from auth.uid() or
      root_event.metadata->>'unifiedHash' is distinct from operation_hash then
      raise exception 'Identificador de operação reutilizado com outros dados.';
    end if;
    select * into saved from public.inventory_items
      where id=root_event.inventory_item_id;
    if saved.id is null then raise exception 'Equipamento salvo não encontrado.'; end if;
    return jsonb_build_object('item',to_jsonb(saved),'alreadyApplied',true,
      'operationId',p_request_id);
  end if;
  if not coalesce(app.can_manage_module_table(p_table_id,'inventory',
    case when p_item_id is null then 'create' else 'update' end),false) then
    raise exception 'Sem permissão para salvar o equipamento no Inventário.';
  end if;
  if p_item_id is not null then
    select * into before_item from public.inventory_items
      where id=p_item_id and table_id=p_table_id for update;
    if before_item.id is null or p_expected_updated_at is null or
      before_item.updated_at is distinct from p_expected_updated_at then
      raise exception 'O equipamento mudou desde a abertura. Reabra e confira antes de salvar.';
    end if;
  end if;
  start_verification := p_values->>'situation'='Verificando' and
    before_item.situation is distinct from 'Verificando';
  if start_verification and (p_item_id is null or
    char_length(btrim(coalesce(p_verification_reason,'')))<3) then
    raise exception 'Cadastre o equipamento e informe o motivo da verificação.';
  end if;
  move_pdv := p_item_id is not null and
    before_item.location is distinct from p_values->>'location' and
    app.inventory_tag_peripheral_type(coalesce(p_values->>'tag',before_item.tag)) is not null and
    (btrim(before_item.location) ~* '^PDV[[:space:]]+[0-9]+$' or
      btrim(coalesce(p_values->>'location','')) ~* '^PDV[[:space:]]+[0-9]+$');
  if move_pdv and char_length(btrim(coalesce(p_movement_reason,''))) not between 5 and 500 then
    raise exception 'Informe o motivo da mudança de Local (5 a 500 caracteres).';
  end if;
  working_values := p_values;
  if start_verification then
    working_values := working_values||jsonb_build_object('situation',before_item.situation);
  end if;
  if move_pdv then
    if p_cleaning is not null then
      working_values := working_values||jsonb_build_object('cleaning_type',before_item.cleaning_type);
    end if;
    saved := public.inventory_save_pdv_peripheral(p_item_id,working_values,
      p_expected_updated_at,p_movement_reason,p_request_id);
    if p_cleaning is not null then
      cleaning_id := md5(p_request_id::text||':cleaning')::uuid;
      perform public.record_inventory_cleaning_with_observation(saved.id,
        saved.updated_at,btrim(coalesce(p_cleaning->>'type','')),
        nullif(p_cleaning->>'performedOn','')::date,cleaning_id,
        coalesce(p_cleaning->>'observations',''));
      select * into saved from public.inventory_items where id=p_item_id;
    end if;
  else
    ordinary := public.save_inventory_item_atomic(p_table_id,p_item_id,
      working_values,p_expected_updated_at,p_log_message,p_cleaning,p_request_id);
    select * into saved from public.inventory_items
      where id=(ordinary->'item'->>'id')::uuid;
  end if;
  if start_verification then
    verification_id := md5(p_request_id::text||':verification')::uuid;
    perform public.start_inventory_verification(saved.id,p_verification_reason,
      verification_id,saved.updated_at);
    update public.equipment_events set
      metadata=metadata||jsonb_build_object('operationId',p_request_id)
      where source_module='control' and metadata->>'requestId'=verification_id::text;
    select * into saved from public.inventory_items where id=saved.id;
  end if;
  if move_pdv then
    select * into root_event from public.equipment_events where id=p_request_id;
  else
    select * into root_event from public.equipment_events
      where source_module='inventory' and
        source_event_key='atomic-save:'||p_request_id::text;
  end if;
  if root_event.id is null then
    raise exception 'Edição sem evento de auditoria; alterações canceladas.';
  end if;
  if move_pdv then
    update public.inventory_item_logs set message=btrim(p_log_message)
      where event_id=root_event.id and inventory_item_id=saved.id;
  end if;
  update public.equipment_events set metadata=metadata||jsonb_build_object(
    'unifiedHash',operation_hash,'operationId',p_request_id,
    'previous',case when p_item_id is null then null else
      to_jsonb(before_item)-'owner_id'-'created_at'-'updated_at' end,
    'next',to_jsonb(saved)-'owner_id'-'created_at'-'updated_at',
    'movementReason',nullif(btrim(coalesce(p_movement_reason,'')),''),
    'verificationReason',nullif(btrim(coalesce(p_verification_reason,'')),''),
    'cleaningEventId',cleaning_id,'verificationRequestId',verification_id),
    affected_modules=jsonb_build_array('inventory') ||
      case when move_pdv then jsonb_build_array('management') else '[]'::jsonb end ||
      case when start_verification then jsonb_build_array('control') else '[]'::jsonb end
    where id=root_event.id;
  insert into public.sync_events(module,operation,details,event_id)
    values('inventory',case when p_item_id is null then 'create' else 'update' end,
      jsonb_build_object('itemId',saved.id,'tableId',p_table_id,
        'equipment',saved.equipment,'tag',saved.tag,'status',saved.status,
        'description',p_log_message,'operationId',p_request_id,
        'targetUrl','inventory.html?table='||p_table_id||'&item='||saved.id),root_event.id);
  return jsonb_build_object('item',to_jsonb(saved),'alreadyApplied',false,
    'operationId',p_request_id,'eventId',root_event.id);
end; $$;
revoke all on function public.save_inventory_edit_unified(
  uuid,uuid,jsonb,timestamptz,text,jsonb,text,text,uuid) from public,anon;
grant execute on function public.save_inventory_edit_unified(
  uuid,uuid,jsonb,timestamptz,text,jsonb,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
