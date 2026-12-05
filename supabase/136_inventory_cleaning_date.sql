-- Classificação e data efetiva de limpeza no Inventário, preservando o histórico existente.
begin;

create function public.inventory_cleaning_summary(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public, app, pg_temp as $$
declare result jsonb;
begin
  if not app.has_active_account() then raise exception 'Conta sem acesso ao Inventário'; end if;
  if not exists (select 1 from public.inventory_items i where i.id = p_item
    and app.can_manage_module_table(i.table_id, 'inventory', 'read')) then return null; end if;
  select jsonb_build_object('currentType', s.current_type, 'lastPerformedAt', s.last_performed_at,
    'lastType', s.last_type, 'dueOn', s.due_on) into result
  from app.equipment_cleaning_state s
  where s.source_module = 'inventory' and s.equipment_id = p_item;
  return result;
end $$;

create function public.record_inventory_cleaning_on_date(
  p_source uuid, p_expected_updated_at timestamptz, p_type text,
  p_performed_on date, p_request_id uuid
) returns uuid language plpgsql security definer set search_path = public, app, pg_temp as $$
declare
  actor uuid := auth.uid();
  item public.inventory_items%rowtype;
  prior public.equipment_events%rowtype;
  previous_at timestamptz;
  performed_at timestamptz;
  due_at date;
  request jsonb;
begin
  if actor is null or p_source is null or p_request_id is null or p_expected_updated_at is null
    or p_type is null or p_type not in ('Completa','Preventiva','Regular','Não realizada')
    or (p_type = 'Não realizada' and p_performed_on is not null)
    or (p_type <> 'Não realizada' and (p_performed_on is null
      or p_performed_on > (now() at time zone 'America/Sao_Paulo')::date)) then
    raise exception 'Informe uma classificação e uma data de limpeza válidas.';
  end if;
  request := jsonb_build_object('source', p_source, 'module', 'inventory',
    'type', p_type, 'performedOn', p_performed_on);
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select * into prior from public.equipment_events where id = p_request_id;
  if found then
    if prior.actor_id = actor and prior.metadata->'request' = request then return p_request_id; end if;
    raise exception 'Identificador já utilizado para outra operação.';
  end if;
  select i.* into item from public.inventory_items i where i.id = p_source for update;
  if item.id is null or not coalesce(app.can_manage_module_table(item.table_id, 'inventory', 'update'), false) then
    raise exception 'Item indisponível para registrar a limpeza.';
  end if;
  if item.updated_at is distinct from p_expected_updated_at then
    raise exception 'O item mudou. Reabra o registro antes de confirmar a limpeza.';
  end if;
  select s.last_performed_at into previous_at from app.equipment_cleaning_state s
    where s.source_module = 'inventory' and s.equipment_id = p_source;
  if p_type <> 'Não realizada' then
    performed_at := (p_performed_on::timestamp + interval '12 hours') at time zone 'America/Sao_Paulo';
    due_at := (p_performed_on + interval '1 month')::date;
    if previous_at is not null and p_performed_on < (previous_at at time zone 'America/Sao_Paulo')::date then
      raise exception 'A data informada é anterior à última limpeza registrada.';
    end if;
  end if;
  perform app.write_equipment_cleaning('inventory', item.id, item.id, item.cleaning_type,
    p_type, p_request_id, p_request_id, actor, item.location, clock_timestamp(), request, false);
  if performed_at is not null then
    update app.equipment_cleaning_state set last_performed_at = performed_at, due_on = due_at
      where source_module = 'inventory' and equipment_id = item.id;
    update public.equipment_events set metadata = metadata || jsonb_build_object(
      'lastPerformedAt', performed_at, 'dueOn', due_at, 'performedOn', p_performed_on)
      where id = p_request_id;
  end if;
  return p_request_id;
end $$;

revoke all on function public.inventory_cleaning_summary(uuid),
  public.record_inventory_cleaning_on_date(uuid,timestamptz,text,date,uuid) from public, anon;
grant execute on function public.inventory_cleaning_summary(uuid),
  public.record_inventory_cleaning_on_date(uuid,timestamptz,text,date,uuid) to authenticated;
commit;
