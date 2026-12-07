-- Amplia o gatilho técnico do Inventário para Defeito sem alterar registros existentes.
-- Aplicar após 139. Reversão: restaurar as definições das funções da migração 057.
begin;
create or replace function app.sync_inventory_maintenance_to_control(p_inventory_item_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  source_item public.inventory_items%rowtype;
  current_control_table_name text;
  current_control_table_id uuid;
  control_items_require_owner boolean;
  control_item_owner_id uuid;
  existing_control_id uuid;
  existing_control_table_id uuid;
  existing_control_status text;
  existing_inventory_id uuid;
  existing_tag text;
  existing_serial text;
  source_tag text;
  source_serial text;
  matching_control_count integer;
  sync_message text;
  control_item_id uuid;
begin
  select item.* into source_item
  from public.inventory_items item
  join public.module_tables table_row on table_row.id = item.table_id
  where item.id = p_inventory_item_id
    and table_row.module = 'inventory'
    and item.status in ('Manutenção', 'Defeito');

  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtext('inventory-control'), hashtext(p_inventory_item_id::text));

  current_control_table_name := app.current_control_maintenance_table_name();
  select table_row.id into current_control_table_id
  from public.module_tables table_row
  where table_row.module = 'control'
    and lower(btrim(table_row.name)) = lower(current_control_table_name)
  order by table_row.created_at desc, table_row.id desc
  limit 1;

  source_tag := app.flux_peripheral_identity_value(source_item.tag);
  source_serial := app.flux_peripheral_identity_value(source_item.serial);

  select count(*) into matching_control_count
  from app.maintenance_control_items item
  where item.inventory_item_id = p_inventory_item_id
    or (source_tag is not null and app.flux_peripheral_identity_value(item.tag) = source_tag)
    or (source_serial is not null and app.flux_peripheral_identity_value(item.serial) = source_serial);
  if matching_control_count > 1 then
    raise exception 'A TAG e o número de série apontam para registros diferentes no Controle TI.';
  end if;

  select item.id, item.table_id, item.status, item.inventory_item_id, item.tag, item.serial
  into existing_control_id, existing_control_table_id, existing_control_status,
       existing_inventory_id, existing_tag, existing_serial
  from app.maintenance_control_items item
  where item.inventory_item_id = p_inventory_item_id
    or (source_tag is not null and app.flux_peripheral_identity_value(item.tag) = source_tag)
    or (source_serial is not null and app.flux_peripheral_identity_value(item.serial) = source_serial)
  order by (item.inventory_item_id = p_inventory_item_id) desc, item.updated_at desc
  limit 1
  for update;

  sync_message := format(
    'Sincronizado automaticamente do Inventário: %s marcado para atendimento técnico (%s).',
    source_item.equipment, source_item.status
  );

  if existing_control_id is not null then
    if existing_inventory_id is not null and existing_inventory_id <> p_inventory_item_id then
      raise exception 'Esta TAG ou número de série já está vinculado a outro item do Inventário no Controle TI.';
    end if;
    if existing_inventory_id is null and (
      (source_tag is not null
        and app.flux_peripheral_identity_value(existing_tag) is not null
        and app.flux_peripheral_identity_value(existing_tag) <> source_tag)
      or (source_serial is not null
        and app.flux_peripheral_identity_value(existing_serial) is not null
        and app.flux_peripheral_identity_value(existing_serial) <> source_serial)
    ) then
      raise exception 'A TAG e o número de série apontam para registros diferentes no Controle TI.';
    end if;

    if existing_control_status in ('Em manutenção', 'Aguardando avaliação', 'Em sala')
      and existing_inventory_id = p_inventory_item_id then
      if existing_control_status = 'Em manutenção' then return false; end if;
      update public.control_items set status = 'Em manutenção'
        where id = existing_control_id;
      perform app.add_management_control_log(existing_control_id, 'update', sync_message);
      return true;
    end if;
    if existing_control_status in ('Em manutenção', 'Aguardando avaliação', 'Em sala')
      and existing_inventory_id is null then
      update public.control_items set inventory_item_id = p_inventory_item_id,
        status = 'Em manutenção'
        where id = existing_control_id;
      perform app.add_management_control_log(existing_control_id, 'update', sync_message);
      return true;
    end if;

    if current_control_table_id is null then
      current_control_table_id := app.ensure_control_month();
    end if;

    perform set_config('app.inventory_to_control_sync', p_inventory_item_id::text, true);
    update public.control_items
    set inventory_item_id = p_inventory_item_id,
        status = 'Em manutenção',
        table_id = current_control_table_id
    where id = existing_control_id;
    perform set_config('app.inventory_to_control_sync', '', true);

    perform app.add_management_control_log(existing_control_id, 'update', sync_message);
    return true;
  end if;

  if current_control_table_id is null then
    current_control_table_id := app.ensure_control_month();
  end if;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'control_items' and column_name = 'owner_id'
  ) into control_items_require_owner;

  if control_items_require_owner then
    select nullif(to_jsonb(table_row) ->> 'owner_id', '')::uuid
    into control_item_owner_id
    from public.module_tables table_row
    where table_row.id = current_control_table_id;

    if control_item_owner_id is null then
      raise exception 'Não foi possível identificar o proprietário da tabela do Controle TI.';
    end if;

    perform set_config('app.inventory_to_control_sync', p_inventory_item_id::text, true);
    execute $insert_control_with_owner$
      insert into public.control_items (
        table_id, owner_id, inventory_item_id, equipment, model, brand, serial, tag,
        sector, entry_date, status, cleaning_type, notes, position
      )
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      returning id
    $insert_control_with_owner$
    into control_item_id
    using current_control_table_id, control_item_owner_id, p_inventory_item_id,
      source_item.equipment, coalesce(nullif(btrim(source_item.model), ''), 'Não informado'), source_item.brand, source_item.serial,
      source_item.tag, source_item.sector, current_date, 'Em manutenção',
      source_item.cleaning_type,
      'Registro criado automaticamente a partir do Inventário para acompanhamento técnico.', 0;
  else
    perform set_config('app.inventory_to_control_sync', p_inventory_item_id::text, true);
    insert into public.control_items (
      table_id, inventory_item_id, equipment, model, brand, serial, tag,
      sector, entry_date, status, cleaning_type, notes, position
    ) values (
      current_control_table_id, p_inventory_item_id,
      source_item.equipment, coalesce(nullif(btrim(source_item.model), ''), 'Não informado'), source_item.brand, source_item.serial,
      source_item.tag, source_item.sector, current_date, 'Em manutenção',
      source_item.cleaning_type,
      'Registro criado automaticamente a partir do Inventário para acompanhamento técnico.', 0
    ) returning id into control_item_id;
  end if;
  perform set_config('app.inventory_to_control_sync', '', true);

  perform app.add_management_control_log(control_item_id, 'create', sync_message);
  return true;
end;
$$;

create or replace function app.sync_control_from_inventory()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Uma alteração vinda do Controle TI já tem seu registro de origem.
  if pg_trigger_depth() > 1 then return new; end if;
  if new.status not in ('Manutenção', 'Defeito') then return new; end if;
  if tg_op = 'UPDATE' and old.status is not distinct from new.status then return new; end if;

  perform app.sync_inventory_maintenance_to_control(new.id);
  return new;
end;
$$;
create or replace function app.sync_inventory_status_from_control()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  inventory_status text;
  resolved_inventory_id uuid;
  matched_item record;
  affected_tables uuid[] := array[]::uuid[];
begin
  -- O Flux atualiza explicitamente apenas sua origem técnica confirmada.
  if nullif(current_setting('app.flux_technical_sync', true), '') is not null then
    return new;
  end if;
  -- O acompanhamento Verificando preserva o status patrimonial da origem.
  if new.followup_kind = 'verification' then return new; end if;
  -- A origem técnica preserva Defeito ao abrir ou atualizar sua própria OS.
  if new.inventory_item_id is not null and
    current_setting('app.inventory_to_control_sync', true) = new.inventory_item_id::text then
    return new;
  end if;
  inventory_status := case new.status
    when 'Manutenção concluída' then 'Reserva'
    when 'Em manutenção' then 'Manutenção'
    when 'Aguardando avaliação' then 'Defeito'
    when 'Em uso' then 'Atenção'
    when 'Em sala' then 'Manutenção'
    when 'Descartado' then 'Troca'
    else null
  end;
  if inventory_status is null then return new; end if;
  resolved_inventory_id := app.resolve_inventory_item_id(
    new.inventory_item_id, new.tag, new.serial);
  if resolved_inventory_id is null then return new; end if;

  for matched_item in
    select item.id, item.table_id, item.equipment, item.brand, item.serial,
           item.tag, item.status as previous_status
    from public.inventory_items item
    where item.status is distinct from inventory_status
      and item.id = resolved_inventory_id
  loop
    update public.inventory_items set status = inventory_status where id = matched_item.id;
    insert into public.inventory_item_logs (inventory_item_id, action, message)
    values (matched_item.id, 'update', format(
      'Status atualizado automaticamente pelo Controle TI: %s -> %s.',
      matched_item.previous_status, inventory_status
    ));
    insert into public.sync_events (module, operation, details)
    values ('inventory', 'update', jsonb_build_object(
      'itemId', matched_item.id, 'tableId', matched_item.table_id,
      'tableName', (select name from public.module_tables where id = matched_item.table_id),
      'equipment', matched_item.equipment, 'brand', matched_item.brand,
      'serial', matched_item.serial, 'tag', matched_item.tag, 'status', inventory_status,
      'description', format('Status sincronizado pelo Controle TI: %s -> %s.',
        matched_item.previous_status, inventory_status),
      'targetUrl', format('inventory.html?table=%s&item=%s', matched_item.table_id, matched_item.id)
    ));
    affected_tables := array_append(affected_tables, matched_item.table_id);
  end loop;

  if coalesce(array_length(affected_tables, 1), 0) > 0 then
    update public.module_tables set position = position + 1 where module = 'inventory';
    update public.module_tables set position = 0 where id = any(affected_tables);
  end if;
  return new;
end;
$$;


commit;
