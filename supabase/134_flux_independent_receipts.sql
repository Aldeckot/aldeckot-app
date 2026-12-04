-- Recebimento sem envio anterior. Inventário e Flux são gravados na mesma transação.
begin;

create table if not exists public.flux_independent_receipts (
  request_id uuid primary key,
  flux_item_id uuid not null unique references public.flux_items(id) on delete restrict,
  inventory_item_id uuid not null references public.inventory_items(id) on delete restrict,
  payload_hash text not null,
  actor_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.flux_independent_receipts enable row level security;
revoke all on public.flux_independent_receipts from public, anon, authenticated;

create or replace function public.flux_register_independent_receipt(
  p_request_id uuid, p_flux_table_id uuid, p_inventory_table_id uuid,
  p_inventory_item_id uuid, p_values jsonb
) returns public.flux_items
language plpgsql security definer set search_path = public, app, pg_temp as $$
declare
  prior public.flux_independent_receipts%rowtype;
  inventory_row public.inventory_items%rowtype;
  saved public.flux_items%rowtype;
  event_id uuid;
  payload_hash text := md5(coalesce(p_values::text, '') || coalesce(p_flux_table_id::text, '')
    || coalesce(p_inventory_table_id::text, '') || coalesce(p_inventory_item_id::text, ''));
  final_status text := nullif(btrim(p_values->>'status'), '');
  final_situation text := nullif(btrim(p_values->>'situation'), '');
  final_sector text := nullif(btrim(p_values->>'sector'), '');
  final_location text := nullif(btrim(p_values->>'location'), '');
  origin_name text := nullif(btrim(p_values->>'origin'), '');
  destination_name text := nullif(btrim(p_values->>'destination'), '');
  receiver_name text := nullif(btrim(p_values->>'receivedBy'), '');
  reason_name text := nullif(btrim(p_values->>'reason'), '');
  receipt_date date := nullif(p_values->>'receivedDate', '')::date;
  old_status text;
  old_sector text;
  old_location text;
  old_situation text;
begin
  if p_request_id is null or p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'Revise os dados do recebimento.';
  end if;
  perform pg_advisory_xact_lock(89134, hashtext(p_request_id::text));
  select * into prior from public.flux_independent_receipts where request_id = p_request_id for update;
  if found then
    if prior.payload_hash <> payload_hash or prior.actor_id <> auth.uid() then
      raise exception 'Identificador de confirmação já utilizado para outros dados.';
    end if;
    select * into saved from public.flux_items where id = prior.flux_item_id;
    return saved;
  end if;
  if auth.uid() is null or not coalesce(app.is_admin(), false)
    or not coalesce(app.can_manage_module_table(p_flux_table_id, 'flux', 'create'), false) then
    raise exception 'Sem permissão para registrar o recebimento no Flux.';
  end if;
  if final_status is null or final_situation is null or reason_name is null
    or final_status not in ('Ativo','Reserva','Manutenção','Inativo','Defeito','Atenção')
    or final_situation not in ('Normal','Atenção','Substituído','Verificando')
    or reason_name not in ('Manutenção','Troca','Aquisição','Transferência','Substituição')
    or final_sector is null or final_location is null or origin_name is null
    or destination_name is null or receiver_name is null
    or receipt_date is null or receipt_date > current_date then
    raise exception 'Informe origem, destino, responsável, motivo, data e estado final válidos.';
  end if;
  if p_inventory_item_id is null then
    if not coalesce(app.can_manage_module_table(p_inventory_table_id, 'inventory', 'create'), false)
      or nullif(btrim(p_values->>'equipment'), '') is null
      or nullif(btrim(p_values->>'model'), '') is null
      or nullif(btrim(p_values->>'brand'), '') is null
      or nullif(btrim(p_values->>'tag'), '') is null
      or nullif(btrim(p_values->>'serial'), '') is null then
      raise exception 'Escolha uma categoria e informe os dados do novo equipamento. Marcadores de ausência são aceitos.';
    end if;
    insert into public.inventory_items
      (table_id, equipment, model, brand, tag, serial, status, situation, sector, location, notes)
    values (p_inventory_table_id, btrim(p_values->>'equipment'), btrim(p_values->>'model'),
      btrim(p_values->>'brand'), btrim(p_values->>'tag'), btrim(p_values->>'serial'),
      final_status, final_situation, final_sector, final_location,
      coalesce(p_values->>'notes', ''))
    returning * into inventory_row;
  else
    select * into inventory_row from public.inventory_items where id = p_inventory_item_id for update;
    if not found then raise exception 'Equipamento de origem não encontrado no Inventário.'; end if;
    if not coalesce(app.can_manage_module_table(inventory_row.table_id, 'inventory', 'update'), false) then
      raise exception 'Sem permissão para atualizar este equipamento.';
    end if;
    if inventory_row.location is distinct from final_location
      and (inventory_row.location ~* '^PDV[[:space:]]+[0-9]+$'
        or final_location ~* '^PDV[[:space:]]+[0-9]+$')
      and upper(btrim(inventory_row.tag)) ~ '^(IMP|PIN|BAL|AJMON|MON|TEC)[0-9]+$' then
      raise exception 'Mudança de periférico entre PDVs exige a conferência própria no Inventário.';
    end if;
    old_status := inventory_row.status;
    old_sector := inventory_row.sector;
    old_location := inventory_row.location;
    old_situation := inventory_row.situation;
    update public.inventory_items set status = final_status, situation = final_situation,
      sector = final_sector, location = final_location
      where id = inventory_row.id returning * into inventory_row;
  end if;
  insert into public.flux_items
    (table_id, movement, equipment, model, brand, tag, serial,
     sender_company, destination_company, sender_responsible, receiver_responsible,
     send_date, received_date, shipping_type, reason, status, notes,
     source_module, source_record_id, inventory_item_id, sector, location)
  values (p_flux_table_id, 'Recebimento', inventory_row.equipment, inventory_row.model,
    inventory_row.brand, inventory_row.tag, inventory_row.serial,
    origin_name, destination_name, coalesce(nullif(btrim(p_values->>'sentBy'), ''), 'Não informado'),
    receiver_name, receipt_date, receipt_date, 'Outro', reason_name, 'Recebido',
    coalesce(p_values->>'notes', ''), 'inventory', inventory_row.id, inventory_row.id,
    final_sector, final_location)
  returning * into saved;
  insert into public.equipment_events
    (source_module, source_event_key, source_id, inventory_item_id, action,
     previous_status, new_status, previous_location, new_location,
     origin_location, destination_location, reason,
     affected_modules, metadata, actor_id)
  values ('flux', 'independent-receipt:' || p_request_id::text, saved.id, inventory_row.id,
    'Recebimento independente', old_status, final_status, old_location, final_location,
    origin_name, destination_name,
    reason_name, '["flux","inventory","supplies"]'::jsonb,
    jsonb_build_object('requestId', p_request_id, 'oldSector', old_sector,
      'newSector', final_sector, 'oldLocation', old_location, 'newLocation', final_location,
      'oldSituation', old_situation, 'newSituation', final_situation), auth.uid())
  returning id into event_id;
  insert into public.inventory_item_logs (inventory_item_id, action, message, event_id)
  values (inventory_row.id, case when p_inventory_item_id is null then 'create' else 'update' end,
    left(format('Recebimento independente: status %s → %s; situação %s → %s; setor %s → %s; local %s → %s. Flux %s.',
      coalesce(old_status,'novo'), final_status, coalesce(old_situation,'novo'), final_situation,
      coalesce(old_sector,'novo'), final_sector, coalesce(old_location,'novo'), final_location,
      saved.id), 500), event_id);
  insert into public.flux_item_logs (flux_item_id, action, message, event_id)
  values (saved.id, 'create', left('Recebimento independente vinculado ao Inventário por ID: '
    || inventory_row.id::text, 500), event_id);
  insert into public.equipment_event_effects (event_id, module, status, attempts, processed_at)
  values (event_id, 'inventory', 'applied', 1, now()),
    (event_id, 'flux', 'applied', 1, now()),
    (event_id, 'supplies', 'skipped', 0, now());
  insert into public.flux_independent_receipts
    (request_id, flux_item_id, inventory_item_id, payload_hash, actor_id)
  values (p_request_id, saved.id, inventory_row.id, payload_hash, auth.uid());
  return saved;
end;
$$;
revoke all on function public.flux_register_independent_receipt(uuid,uuid,uuid,uuid,jsonb)
  from public, anon;
grant execute on function public.flux_register_independent_receipt(uuid,uuid,uuid,uuid,jsonb)
  to authenticated;
commit;
