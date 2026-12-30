-- A confirmação da abertura, a mudança de origem e a OS compartilham a transação.
begin;

alter table public.control_cases
  add column if not exists opening_details jsonb,
  add column if not exists opening_operation_id uuid,
  add column if not exists opening_origin text;

create function app.capture_control_case_opening() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
declare details jsonb; operation_id text;
begin
  operation_id := nullif(current_setting('app.case_opening_operation',true),'');
  if operation_id is null then return new; end if;
  details := nullif(current_setting('app.case_opening_details',true),'')::jsonb;
  if jsonb_typeof(details) is distinct from 'object'
    or char_length(btrim(coalesce(details->>'symptom',''))) not between 3 and 2000 then
    raise exception 'Descreva os sintomas antes de abrir o chamado.';
  end if;
  new.opening_details := details;
  new.opening_operation_id := operation_id::uuid;
  new.opening_origin := nullif(current_setting('app.case_opening_origin',true),'');
  return new;
end; $$;
create trigger capture_control_case_opening before insert on public.control_cases
  for each row execute function app.capture_control_case_opening();

create function app.validate_case_opening(p_opening jsonb) returns void
language plpgsql immutable set search_path=public,app,pg_temp as $$
declare field text;
begin
  if jsonb_typeof(p_opening) is distinct from 'object'
    or char_length(btrim(coalesce(p_opening->>'symptom',''))) not between 3 and 2000 then
    raise exception 'Informe os sintomas do chamado (3 a 2000 caracteres).';
  end if;
  foreach field in array array['tests','results','attemptedFixes','observations'] loop
    if char_length(coalesce(p_opening->>field,''))>2000 then
      raise exception 'Campo de abertura excede 2000 caracteres: %',field;
    end if;
  end loop;
end; $$;

create function public.save_inventory_edit_with_case(
  p_table_id uuid,p_item_id uuid,p_values jsonb,p_expected_updated_at timestamptz,
  p_log_message text,p_cleaning jsonb,p_movement_reason text,
  p_verification_reason text,p_request_id uuid,p_opening jsonb
) returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare saved jsonb; case_row public.control_cases%rowtype;
begin
  perform app.validate_case_opening(p_opening);
  perform set_config('app.case_opening_operation',p_request_id::text,true);
  perform set_config('app.case_opening_details',p_opening::text,true);
  perform set_config('app.case_opening_origin','inventory',true);
  saved := public.save_inventory_edit_unified(p_table_id,p_item_id,p_values,
    p_expected_updated_at,p_log_message,p_cleaning,p_movement_reason,
    p_verification_reason,p_request_id);
  select c.* into case_row from public.control_cases c
    left join public.control_items ci on ci.id=c.control_item_id
    where c.followup_kind='maintenance' and c.ticket_state not in ('Concluído','Cancelado')
      and (ci.inventory_item_id=(saved->'item'->>'id')::uuid
        or (c.source_module='inventory' and c.source_id=(saved->'item'->>'id')::uuid))
    order by c.opened_at desc,c.id desc limit 1 for update of c;
  if case_row.id is null then raise exception 'A alteração não abriu um chamado vinculado; nada foi salvo.'; end if;
  if case_row.opening_details is null then
    update public.control_cases set opening_details=p_opening,
      opening_operation_id=p_request_id,opening_origin='inventory' where id=case_row.id;
  end if;
  return saved||jsonb_build_object('caseId',case_row.id);
end; $$;

create function public.save_management_with_case(
  p_table_id uuid,p_existing_id uuid,p_payload jsonb,p_position integer,
  p_expected_updated_at timestamptz,p_opening jsonb,p_request_id uuid
) returns public.module_records language plpgsql security definer
set search_path=public,app,pg_temp as $$
declare saved public.module_records%rowtype; case_row public.control_cases%rowtype;
begin
  perform app.validate_case_opening(p_opening);
  if auth.uid() is null or p_request_id is null
    or jsonb_typeof(p_payload) is distinct from 'object'
    or not coalesce(app.can_manage_module_table(p_table_id,'management',
      case when p_existing_id is null then 'create' else 'update' end),false) then
    raise exception 'Sem permissão ou dados incompletos para abrir o chamado.';
  end if;
  perform set_config('app.case_opening_operation',p_request_id::text,true);
  perform set_config('app.case_opening_details',p_opening::text,true);
  perform set_config('app.case_opening_origin','management',true);
  if p_existing_id is null then
    insert into public.module_records(table_id,payload,position)
      values(p_table_id,p_payload,greatest(0,p_position)) returning * into saved;
  else
    update public.module_records set payload=p_payload
      where id=p_existing_id and table_id=p_table_id and updated_at=p_expected_updated_at
      returning * into saved;
  end if;
  if saved.id is null then raise exception 'O computador mudou. Reabra o registro antes de salvar.'; end if;
  select c.* into case_row from public.control_cases c
    join public.control_items ci on ci.id=c.control_item_id
    where ci.management_record_id=saved.id and c.followup_kind='maintenance'
      and c.ticket_state not in ('Concluído','Cancelado')
    order by c.opened_at desc,c.id desc limit 1 for update of c;
  if case_row.id is null then raise exception 'A alteração não abriu um chamado vinculado; nada foi salvo.'; end if;
  if case_row.opening_details is null then
    update public.control_cases set opening_details=p_opening,
      opening_operation_id=p_request_id,opening_origin='management' where id=case_row.id;
  end if;
  return saved;
end; $$;

create function public.flux_confirm_movement_with_case(
  p_table_id uuid,p_existing_id uuid,p_payload jsonb,p_review_token text,
  p_request_id uuid,p_log_message text,p_opening jsonb
) returns public.flux_items language plpgsql security definer
set search_path=public,app,pg_temp as $$
declare saved public.flux_items%rowtype; case_row public.control_cases%rowtype;
  matches integer; matched_case_id uuid;
begin
  perform app.validate_case_opening(p_opening);
  if auth.uid() is null or p_request_id is null then raise exception 'Sessão ou operação inválida.'; end if;
  perform set_config('app.case_opening_operation',p_request_id::text,true);
  perform set_config('app.case_opening_details',p_opening::text,true);
  perform set_config('app.case_opening_origin','flux',true);
  saved := public.flux_confirm_movement(p_table_id,p_existing_id,p_payload,
    p_review_token,p_request_id,p_log_message);
  select count(*),min(c.id::text)::uuid into matches,matched_case_id
    from public.control_cases c join public.control_items ci on ci.id=c.control_item_id
    where c.followup_kind='maintenance' and c.ticket_state not in ('Concluído','Cancelado')
      and ((saved.inventory_item_id is not null and ci.inventory_item_id=saved.inventory_item_id)
        or (saved.source_module='management' and ci.management_record_id=saved.source_record_id)
        or (saved.equipment_uid is not null and ci.flux_equipment_uid=saved.equipment_uid));
  if matches<>1 then raise exception 'Não foi possível vincular unicamente o envio à OS; nenhuma alteração foi salva.'; end if;
  select * into case_row from public.control_cases where id=matched_case_id for update;
  update public.control_cases set opening_details=coalesce(opening_details,
      p_opening||jsonb_build_object('fluxMovementId',saved.id)),
      opening_operation_id=coalesce(opening_operation_id,p_request_id),
      opening_origin=coalesce(opening_origin,'flux')
    where id=case_row.id;
  if saved.movement='Envio' and saved.reason='Manutenção' then
    insert into public.operational_case_flux_links(send_id,case_id)
      values(saved.id,case_row.id) on conflict (send_id) do nothing;
    if not exists(select 1 from public.operational_case_flux_links
      where send_id=saved.id and case_id=case_row.id) then
      raise exception 'Envio vinculado a outra OS; nenhuma alteração foi salva.';
    end if;
  end if;
  return saved;
end; $$;

revoke all on function public.save_inventory_edit_with_case(uuid,uuid,jsonb,timestamptz,text,jsonb,text,text,uuid,jsonb) from public,anon;
grant execute on function public.save_inventory_edit_with_case(uuid,uuid,jsonb,timestamptz,text,jsonb,text,text,uuid,jsonb) to authenticated;
revoke all on function public.save_management_with_case(uuid,uuid,jsonb,integer,timestamptz,jsonb,uuid) from public,anon;
grant execute on function public.save_management_with_case(uuid,uuid,jsonb,integer,timestamptz,jsonb,uuid) to authenticated;
revoke all on function public.flux_confirm_movement_with_case(uuid,uuid,jsonb,text,uuid,text,jsonb) from public,anon;
grant execute on function public.flux_confirm_movement_with_case(uuid,uuid,jsonb,text,uuid,text,jsonb) to authenticated;
revoke all on function app.capture_control_case_opening() from public,anon,authenticated;
revoke all on function app.validate_case_opening(jsonb) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
