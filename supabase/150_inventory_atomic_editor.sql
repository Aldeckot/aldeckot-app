-- Salva os campos patrimoniais, histórico e eventual limpeza em uma transação.
begin;

create function public.save_inventory_item_atomic(
  p_table_id uuid, p_item_id uuid, p_values jsonb,
  p_expected_updated_at timestamptz, p_log_message text,
  p_cleaning jsonb, p_request_id uuid
) returns jsonb language plpgsql security definer
set search_path=public,app,pg_temp as $$
declare
  item public.inventory_items%rowtype;
  prior public.equipment_events%rowtype;
  event_id uuid;
  cleaning_id uuid;
  digest text;
  action_name text;
  cleaning_type text;
  cleaning_day date;
begin
  if auth.uid() is null or not app.has_active_account() or
    p_table_id is null or p_request_id is null or
    jsonb_typeof(p_values) is distinct from 'object' or
    (p_cleaning is not null and jsonb_typeof(p_cleaning)<>'object') or
    char_length(btrim(coalesce(p_log_message,''))) not between 1 and 500 then
    raise exception 'Dados da edição incompletos.';
  end if;
  if not coalesce(app.can_manage_module_table(p_table_id,'inventory',
    case when p_item_id is null then 'create' else 'update' end),false) then
    raise exception 'Sem permissão para salvar o equipamento no Inventário.';
  end if;
  digest := md5(concat_ws('|',p_table_id,p_item_id,p_values::text,
    p_expected_updated_at,p_log_message,coalesce(p_cleaning::text,'')));
  perform pg_advisory_xact_lock(hashtext('inventory-atomic-save'),hashtext(p_request_id::text));
  select * into prior from public.equipment_events
    where source_module='inventory' and source_event_key='atomic-save:'||p_request_id::text;
  if found then
    if prior.actor_id is distinct from auth.uid() or
      prior.metadata->>'requestHash' is distinct from digest then
      raise exception 'Identificador de salvamento reutilizado com outros dados.';
    end if;
    select * into item from public.inventory_items where id=prior.source_id;
    if item.id is null then raise exception 'Equipamento salvo não encontrado.'; end if;
    return jsonb_build_object('item',to_jsonb(item),'alreadyApplied',true);
  end if;
  if p_item_id is not null then
    select * into item from public.inventory_items where id=p_item_id for update;
    if item.id is null or item.table_id is distinct from p_table_id or
      p_expected_updated_at is null or item.updated_at is distinct from p_expected_updated_at then
      raise exception 'O equipamento mudou desde a abertura. Reabra e confira antes de salvar.';
    end if;
    action_name := 'update';
  else
    action_name := 'create';
  end if;
  if p_cleaning is not null then
    cleaning_type := btrim(coalesce(p_cleaning->>'type',''));
    if cleaning_type not in ('Completa','Preventiva','Regular','Não realizada') then
      raise exception 'Classificação da limpeza inválida.';
    end if;
    cleaning_day := nullif(p_cleaning->>'performedOn','')::date;
    if char_length(btrim(coalesce(p_cleaning->>'observations','')))>500 then
      raise exception 'A observação de limpeza deve ter até 500 caracteres.';
    end if;
    if p_item_id is null then
      raise exception 'Cadastre o equipamento antes de registrar uma limpeza.';
    end if;
  end if;
  if p_item_id is null then
    insert into public.inventory_items(table_id,equipment,model,brand,serial,tag,
      sector,location,status,situation,cleaning_type,notes,position,branch_id)
    values(p_table_id,btrim(coalesce(p_values->>'equipment','')),
      btrim(coalesce(p_values->>'model','')),coalesce(p_values->>'brand',''),
      coalesce(p_values->>'serial',''),coalesce(p_values->>'tag',''),
      coalesce(p_values->>'sector',''),coalesce(p_values->>'location',''),
      p_values->>'status',p_values->>'situation',
      coalesce(p_values->>'cleaning_type','Não realizada'),
      coalesce(p_values->>'notes',''),0,
      nullif(p_values->>'branch_id','')::uuid) returning * into item;
  else
    update public.inventory_items as target set
      equipment=btrim(coalesce(p_values->>'equipment','')),
      model=btrim(coalesce(p_values->>'model','')),
      brand=coalesce(p_values->>'brand',''),
      serial=case when p_values ? 'serial' then coalesce(p_values->>'serial','') else target.serial end,
      tag=case when p_values ? 'tag' then coalesce(p_values->>'tag','') else target.tag end,
      sector=coalesce(p_values->>'sector',''),
      location=coalesce(p_values->>'location',''),
      status=p_values->>'status',situation=p_values->>'situation',
      cleaning_type=case when p_cleaning is null then
        coalesce(p_values->>'cleaning_type',target.cleaning_type) else target.cleaning_type end,
      notes=coalesce(p_values->>'notes',''),
      branch_id=case when p_values ? 'branch_id'
        then nullif(p_values->>'branch_id','')::uuid else target.branch_id end
      where target.id=p_item_id returning * into item;
  end if;
  insert into public.equipment_events(source_module,source_event_key,source_id,
    inventory_item_id,action,affected_modules,metadata,actor_id)
  values('inventory','atomic-save:'||p_request_id::text,item.id,item.id,
    case when action_name='create' then 'Equipamento cadastrado'
      else 'Equipamento atualizado' end,'["inventory"]'::jsonb,
    jsonb_build_object('requestHash',digest,'cleaningQueued',p_cleaning is not null),
    auth.uid()) returning id into event_id;
  insert into public.inventory_item_logs(inventory_item_id,action,message,event_id)
    values(item.id,action_name,btrim(p_log_message),event_id);
  if p_cleaning is not null then
    cleaning_id := md5(p_request_id::text||':cleaning')::uuid;
    perform public.record_inventory_cleaning_with_observation(item.id,
      item.updated_at,cleaning_type,cleaning_day,cleaning_id,
      coalesce(p_cleaning->>'observations',''));
    select * into item from public.inventory_items where id=item.id;
  end if;
  return jsonb_build_object('item',to_jsonb(item),'alreadyApplied',false,
    'eventId',event_id,'cleaningEventId',cleaning_id);
end; $$;
revoke all on function public.save_inventory_item_atomic(
  uuid,uuid,jsonb,timestamptz,text,jsonb,uuid) from public,anon;
grant execute on function public.save_inventory_item_atomic(
  uuid,uuid,jsonb,timestamptz,text,jsonb,uuid) to authenticated;

commit;
