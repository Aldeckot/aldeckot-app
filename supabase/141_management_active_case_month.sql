-- Gestão TI: reaproveita o atendimento ativo no mês original e cria mês só para nova OS.
begin;
create or replace function app.sync_management_record_to_control(
  p_management_record_id uuid,
  p_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_control_table_name text;
  current_control_table_id uuid;
  control_items_require_owner boolean;
  control_item_owner_id uuid;
  existing_control_id uuid;
  existing_control_table_id uuid;
  existing_control_status text;
  existing_control_management_id uuid;
  existing_tag text;
  existing_serial text;
  source_tag text;
  source_serial text;
  equipment_name text;
  model_name text;
  cleaning_value text;
  sync_message text;
  control_item_id uuid;
  matching_count integer;
begin
  if not app.management_requires_control(p_payload) then
    return false;
  end if;

  if not exists (
    select 1
    from public.module_records record_row
    join public.module_tables table_row on table_row.id = record_row.table_id
    where record_row.id = p_management_record_id
      and table_row.module = 'management'
  ) then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtext('management-control'), hashtext(p_management_record_id::text));
  source_tag := app.flux_peripheral_identity_value(p_payload ->> 'tag');
  source_serial := app.flux_peripheral_identity_value(
    coalesce(p_payload ->> 'serial', p_payload ->> 'numeroSerie'));
  select count(*) into matching_count from app.maintenance_control_items c
    where c.management_record_id = p_management_record_id
      or (source_tag is not null and app.flux_peripheral_identity_value(c.tag) = source_tag)
      or (source_serial is not null and app.flux_peripheral_identity_value(c.serial) = source_serial);
  if matching_count > 1 then
    raise exception 'TAG e série apontam para ordens de serviço diferentes no Controle TI.';
  end if;
  -- Uma OS em andamento permanece no período em que foi aberta.
  select c.id, c.status, c.management_record_id, c.tag, c.serial
    into existing_control_id, existing_control_status, existing_control_management_id,
      existing_tag, existing_serial
    from app.maintenance_control_items c
    where c.management_record_id = p_management_record_id
      or (source_tag is not null and app.flux_peripheral_identity_value(c.tag) = source_tag)
      or (source_serial is not null and app.flux_peripheral_identity_value(c.serial) = source_serial)
    order by (c.management_record_id = p_management_record_id) desc, c.updated_at desc
    limit 1 for update;
  if existing_control_id is not null then
    if existing_control_management_id is not null
      and existing_control_management_id <> p_management_record_id then
      raise exception 'A identidade encontrada já pertence a outro computador da Gestão TI.';
    end if;
    if (source_tag is not null and app.flux_peripheral_identity_value(existing_tag) is not null
      and app.flux_peripheral_identity_value(existing_tag) <> source_tag)
      or (source_serial is not null and app.flux_peripheral_identity_value(existing_serial) is not null
        and app.flux_peripheral_identity_value(existing_serial) <> source_serial) then
      raise exception 'TAG e série não confirmam a mesma identidade no Controle TI.';
    end if;
  end if;
  if existing_control_id is not null
    and existing_control_status in ('Em manutenção', 'Aguardando avaliação', 'Em sala') then
    if existing_control_management_id = p_management_record_id
      and existing_control_status = 'Em manutenção' then return false; end if;
    update public.control_items set management_record_id = p_management_record_id,
      status = 'Em manutenção' where id = existing_control_id;
    perform app.add_management_control_log(existing_control_id, 'update',
      'Classificação técnica atualizada na Gestão TI; OS ativa preservada no período original.');
    return true;
  end if;

  current_control_table_name := app.current_control_maintenance_table_name();
  select table_row.id
  into current_control_table_id
  from public.module_tables table_row
  where table_row.module = 'control'
    and lower(btrim(table_row.name)) = lower(current_control_table_name)
  order by table_row.created_at desc, table_row.id desc
  limit 1;

  if current_control_table_id is null then
    current_control_table_id := app.ensure_control_month();
  end if;

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'control_items'
      and column_name = 'owner_id'
  ) into control_items_require_owner;

  if control_items_require_owner then
    select nullif(to_jsonb(table_row) ->> 'owner_id', '')::uuid
    into control_item_owner_id
    from public.module_tables table_row
    where table_row.id = current_control_table_id;

    if control_item_owner_id is null then
      select nullif(to_jsonb(item) ->> 'owner_id', '')::uuid
      into control_item_owner_id
      from app.maintenance_control_items item
      where item.table_id = current_control_table_id
      order by item.updated_at desc
      limit 1;
    end if;

    if control_item_owner_id is null then
      raise exception 'Não foi possível identificar o proprietário da tabela do Controle TI';
    end if;
  end if;

  equipment_name := coalesce(
    nullif(btrim(p_payload ->> 'equipment'), ''),
    nullif(btrim(p_payload ->> 'terminal'), ''),
    'Terminal sem nome'
  );
  model_name := coalesce(nullif(btrim(p_payload ->> 'model'), ''), 'Não informado');
  cleaning_value := case lower(btrim(coalesce(p_payload ->> 'cleaning', '')))
    when 'completa' then 'Completa'
    when 'preventiva' then 'Preventiva'
    when 'regular' then 'Regular'
    else 'Não realizada'
  end;
  sync_message := format(
    'Sincronizado automaticamente da Gestão TI: %s marcado para manutenção.',
    equipment_name
  );

  select count(*) into matching_count from app.maintenance_control_items item
    where item.management_record_id = p_management_record_id
      or (source_tag is not null and app.flux_peripheral_identity_value(item.tag) = source_tag)
      or (source_serial is not null and app.flux_peripheral_identity_value(item.serial) = source_serial);
  if matching_count > 1 then
    raise exception 'TAG e série apontam para ordens de serviço diferentes no Controle TI.';
  end if;

  select item.id, item.table_id, item.status, item.management_record_id, item.tag, item.serial
  into existing_control_id, existing_control_table_id, existing_control_status,
    existing_control_management_id, existing_tag, existing_serial
  from app.maintenance_control_items item
  where item.management_record_id = p_management_record_id
    or (source_tag is not null and app.flux_peripheral_identity_value(item.tag) = source_tag)
    or (source_serial is not null and app.flux_peripheral_identity_value(item.serial) = source_serial)
  order by (item.management_record_id = p_management_record_id) desc, item.updated_at desc
  limit 1
  for update;

  if existing_control_id is not null then
    if existing_control_management_id is not null
      and existing_control_management_id <> p_management_record_id then
      raise exception 'A identidade encontrada já pertence a outro computador da Gestão TI.';
    end if;
    if (source_tag is not null and app.flux_peripheral_identity_value(existing_tag) is not null
      and app.flux_peripheral_identity_value(existing_tag) <> source_tag)
      or (source_serial is not null and app.flux_peripheral_identity_value(existing_serial) is not null
        and app.flux_peripheral_identity_value(existing_serial) <> source_serial) then
      raise exception 'TAG e série não confirmam a mesma identidade no Controle TI.';
    end if;

    update public.control_items
    set management_record_id = p_management_record_id,
        status = 'Em manutenção',
        table_id = current_control_table_id
    where id = existing_control_id;

    perform app.add_management_control_log(existing_control_id, 'update', sync_message);
    return true;
  end if;

  if control_items_require_owner then
    execute $insert_control_item_with_owner$
      insert into public.control_items (
        table_id, owner_id, management_record_id, equipment, model, brand, serial, tag,
        sector, entry_date, status, cleaning_type, notes, position
      )
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      returning id
    $insert_control_item_with_owner$
    into control_item_id
    using current_control_table_id, control_item_owner_id, p_management_record_id,
      equipment_name, model_name, coalesce(p_payload ->> 'brand', ''),
      coalesce(p_payload ->> 'serial', p_payload ->> 'numeroSerie', ''), coalesce(p_payload ->> 'tag', ''),
      coalesce(nullif(btrim(p_payload ->> 'sector'), ''), nullif(btrim(p_payload ->> 'area'), ''), ''),
      current_date, 'Em manutenção', cleaning_value,
      'Registro criado automaticamente a partir da Gestão TI para acompanhamento técnico.', 0;
  else
    insert into public.control_items (
      table_id, management_record_id, equipment, model, brand, serial, tag,
      sector, entry_date, status, cleaning_type, notes, position
    )
    values (
      current_control_table_id,
      p_management_record_id,
      equipment_name,
      model_name,
      coalesce(p_payload ->> 'brand', ''),
      coalesce(p_payload ->> 'serial', p_payload ->> 'numeroSerie', ''),
      coalesce(p_payload ->> 'tag', ''),
      coalesce(nullif(btrim(p_payload ->> 'sector'), ''), nullif(btrim(p_payload ->> 'area'), ''), ''),
      current_date,
      'Em manutenção',
      cleaning_value,
      'Registro criado automaticamente a partir da Gestão TI para acompanhamento técnico.',
      0
    )
    returning id into control_item_id;
  end if;

  perform app.add_management_control_log(control_item_id, 'create', sync_message);
  return true;
end;
$$;


commit;
