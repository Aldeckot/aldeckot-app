-- Guarda a observação no mesmo evento da limpeza, sem alterar o histórico anterior.
begin;

create function public.record_inventory_cleaning_with_observation(
  p_source uuid, p_expected_updated_at timestamptz, p_type text,
  p_performed_on date, p_request_id uuid, p_observations text
) returns uuid language plpgsql security definer
  set search_path = public, app, pg_temp as $$
declare
  event_id uuid;
  prior_observations text;
  clean_observations text := btrim(coalesce(p_observations, ''));
begin
  if char_length(clean_observations) > 500 then
    raise exception 'A observação deve ter no máximo 500 caracteres.';
  end if;
  event_id := public.record_inventory_cleaning_on_date(
    p_source, p_expected_updated_at, p_type, p_performed_on, p_request_id);
  select metadata->>'observations' into prior_observations
    from public.equipment_events where id = event_id for update;
  if not found then
    raise exception 'O registro não gerou um evento de limpeza.';
  end if;
  if prior_observations is not null and prior_observations is distinct from clean_observations then
    raise exception 'Esta operação já foi registrada com outra observação.';
  end if;
  update public.equipment_events
    set metadata = metadata || jsonb_build_object('observations', clean_observations)
    where id = event_id;
  return event_id;
end;
$$;

revoke all on function public.record_inventory_cleaning_with_observation(
  uuid,timestamptz,text,date,uuid,text) from public, anon;
grant execute on function public.record_inventory_cleaning_with_observation(
  uuid,timestamptz,text,date,uuid,text) to authenticated;

commit;
