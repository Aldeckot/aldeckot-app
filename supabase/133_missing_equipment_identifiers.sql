-- Marcadores de ausência são valores de apresentação, não identidades.
-- Preserva os dados e os vínculos por ID existentes.
begin;

create or replace function app.real_equipment_identifier(p_value text)
returns text language sql immutable set search_path = public as $$
  select case when lower(btrim(coalesce(p_value, ''))) in ('', '-', '#', '##', '*', '***')
    then null else lower(btrim(p_value)) end;
$$;

drop index if exists public.inventory_items_valid_tag_unique_idx;
create unique index inventory_items_valid_tag_unique_idx
  on public.inventory_items (app.real_equipment_identifier(tag))
  where app.real_equipment_identifier(tag) is not null;
-- A série real precisa da mesma garantia inclusive entre inserções concorrentes.
-- Se houver conflito legado, a transação aborta sem tocar em nenhum registro.
create unique index if not exists inventory_items_valid_serial_unique_idx
  on public.inventory_items (app.real_equipment_identifier(serial))
  where app.real_equipment_identifier(serial) is not null;

create or replace function app.prevent_inventory_identity_duplicate()
returns trigger language plpgsql security definer set search_path = public, app as $$
declare
  incoming_tag text := app.real_equipment_identifier(new.tag);
  incoming_serial text := app.real_equipment_identifier(new.serial);
begin
  if tg_op = 'UPDATE' and new.tag is not distinct from old.tag
    and new.serial is not distinct from old.serial then return new; end if;
  if incoming_tag is not null and exists (
    select 1 from public.inventory_items i where i.id <> new.id
      and app.real_equipment_identifier(i.tag) = incoming_tag
  ) then raise exception using errcode = '23505', message = 'Esta TAG já está cadastrada no Inventário.'; end if;
  if incoming_serial is not null and exists (
    select 1 from public.inventory_items i where i.id <> new.id
      and app.real_equipment_identifier(i.serial) = incoming_serial
  ) then raise exception using errcode = '23505', message = 'Este número de série já está cadastrado no Inventário.'; end if;
  return new;
end;
$$;

create or replace function app.prevent_control_identity_duplicate()
returns trigger language plpgsql security definer set search_path = public, app, pg_temp as $$
declare
  incoming_tag text := app.real_equipment_identifier(new.tag);
  incoming_serial text := app.real_equipment_identifier(new.serial);
begin
  if tg_op = 'UPDATE' and new.tag is not distinct from old.tag
    and new.serial is not distinct from old.serial then return new; end if;
  if incoming_tag is not null and exists (
    select 1 from public.control_items i where i.id <> new.id
      and app.real_equipment_identifier(i.tag) = incoming_tag
      and not (new.followup_kind = 'maintenance' and i.followup_kind = 'verification'
        and i.status = 'Verificação concluída'
        and i.verification_inventory_item_id = new.inventory_item_id)
  ) then raise exception using errcode = '23505', message = 'Esta TAG já está cadastrada no Controle TI.'; end if;
  if incoming_serial is not null and exists (
    select 1 from public.control_items i where i.id <> new.id
      and app.real_equipment_identifier(i.serial) = incoming_serial
      and not (new.followup_kind = 'maintenance' and i.followup_kind = 'verification'
        and i.status = 'Verificação concluída'
        and i.verification_inventory_item_id = new.inventory_item_id)
  ) then raise exception using errcode = '23505', message = 'Este número de série já está cadastrado no Controle TI.'; end if;
  return new;
end;
$$;

create or replace function app.prevent_management_identity_duplicate()
returns trigger language plpgsql security definer set search_path = public, app as $$
declare
  incoming_tag text := app.real_equipment_identifier(new.payload ->> 'tag');
  incoming_serial text := app.real_equipment_identifier(coalesce(new.payload ->> 'serial', new.payload ->> 'numeroSerie'));
begin
  if current_setting('app.management_transfer_in_progress', true) = 'on' then return new; end if;
  if not exists (select 1 from public.module_tables t
    where t.id = new.table_id and t.module = 'management') then return new; end if;
  if tg_op = 'UPDATE' and (new.payload ->> 'tag') is not distinct from (old.payload ->> 'tag')
    and coalesce(new.payload ->> 'serial', new.payload ->> 'numeroSerie', '') is not distinct from
      coalesce(old.payload ->> 'serial', old.payload ->> 'numeroSerie', '') then return new; end if;
  if incoming_tag is not null and exists (
    select 1 from public.module_records r join public.module_tables t on t.id = r.table_id
    where t.module = 'management' and r.id <> new.id
      and app.real_equipment_identifier(r.payload ->> 'tag') = incoming_tag
  ) then raise exception using errcode = '23505', message = 'Esta TAG já está vinculada a outro terminal da Gestão TI.'; end if;
  if incoming_serial is not null and exists (
    select 1 from public.module_records r join public.module_tables t on t.id = r.table_id
    where t.module = 'management' and r.id <> new.id
      and app.real_equipment_identifier(coalesce(r.payload ->> 'serial', r.payload ->> 'numeroSerie')) = incoming_serial
  ) then raise exception using errcode = '23505', message = 'Este número de série já está vinculado a outro terminal da Gestão TI.'; end if;
  return new;
end;
$$;

create or replace function app.assign_flux_equipment_uid()
returns trigger language plpgsql security definer set search_path = public, app as $$
declare
  existing_uid uuid;
  matching_count integer;
  real_serial text := app.real_equipment_identifier(new.serial);
begin
  if new.management_computer_id is not null then
    new.equipment_uid := new.management_computer_id;
    return new;
  end if;
  if new.return_of is not null then
    select equipment_uid into existing_uid from public.flux_items where id = new.return_of;
    if not found then raise exception 'Envio de origem não encontrado.'; end if;
    new.equipment_uid := coalesce(existing_uid, gen_random_uuid());
    return new;
  end if;
  if new.source_module is not null then
    if new.source_module = 'flux' then
      select equipment_uid into existing_uid from public.flux_items where id = new.source_record_id;
    else
      select count(distinct equipment_uid) into matching_count from public.flux_items
        where source_module = new.source_module and source_record_id = new.source_record_id
          and equipment_uid is not null;
      if matching_count > 1 then
        raise exception 'Identidade Flux ambígua para esta origem. Regularize antes de continuar.';
      end if;
      select equipment_uid into existing_uid from public.flux_items
        where source_module = new.source_module and source_record_id = new.source_record_id
          and equipment_uid is not null limit 1;
    end if;
    new.equipment_uid := coalesce(existing_uid, new.equipment_uid, gen_random_uuid());
    return new;
  end if;
  if new.movement = 'Envio' and real_serial is not null then
    if exists (select 1 from public.inventory_items i
        where app.real_equipment_identifier(i.serial) = real_serial)
      or exists (select 1 from public.module_records r
        join public.module_tables t on t.id = r.table_id
        where t.module = 'management'
          and app.real_equipment_identifier(coalesce(r.payload->>'serial', r.payload->>'numeroSerie')) = real_serial)
      or exists (select 1 from public.flux_items f
        where app.real_equipment_identifier(f.serial) = real_serial) then
      raise exception 'Esta série já consta no sistema. Selecione o equipamento existente ou regularize a identidade.';
    end if;
  end if;
  new.equipment_uid := coalesce(new.equipment_uid, gen_random_uuid());
  return new;
end;
$$;

-- Vínculos antigos do Controle TI e da Gestão TI passam pelo mesmo critério.
-- O UUID explícito continua tendo prioridade; marcadores nunca viram chaves.
create or replace function app.resolve_inventory_item_id(
  p_item_id uuid, p_tag text, p_serial text
) returns uuid language plpgsql stable set search_path = public, app as $$
declare
  tag_key text := app.real_equipment_identifier(p_tag);
  serial_key text := app.real_equipment_identifier(p_serial);
  matching_count integer;
  matched_id uuid;
  matched_tag text;
  matched_serial text;
begin
  if tag_key in ('n/a', 'sem tag') then tag_key := null; end if;
  if serial_key in ('n/a', 'sem número', 'sem numero') then serial_key := null; end if;
  if p_item_id is not null then
    if not exists (select 1 from public.inventory_items where id = p_item_id) then
      raise exception 'Equipamento do Inventário não encontrado para o UUID informado.';
    end if;
    if (tag_key is not null and exists (select 1 from public.inventory_items
      where id <> p_item_id and app.real_equipment_identifier(tag) = tag_key))
      or (serial_key is not null and exists (select 1 from public.inventory_items
      where id <> p_item_id and app.real_equipment_identifier(serial) = serial_key)) then
      raise exception 'A TAG ou o número de série aponta para outro equipamento do Inventário.';
    end if;
    return p_item_id;
  end if;
  if tag_key is null and serial_key is null then return null; end if;
  select count(*) into matching_count from public.inventory_items item
    where (tag_key is not null and app.real_equipment_identifier(item.tag) = tag_key)
       or (serial_key is not null and app.real_equipment_identifier(item.serial) = serial_key);
  if matching_count = 0 then return null; end if;
  if matching_count > 1 then
    raise exception 'TAG e número de série apontam para equipamentos diferentes ou duplicados no Inventário.';
  end if;
  select item.id, app.real_equipment_identifier(item.tag), app.real_equipment_identifier(item.serial)
    into matched_id, matched_tag, matched_serial from public.inventory_items item
    where (tag_key is not null and app.real_equipment_identifier(item.tag) = tag_key)
       or (serial_key is not null and app.real_equipment_identifier(item.serial) = serial_key);
  if (tag_key is not null and matched_tag is distinct from tag_key)
    or (serial_key is not null and matched_serial is distinct from serial_key) then
    raise exception 'TAG e número de série não confirmam a mesma identidade no Inventário.';
  end if;
  return matched_id;
end;
$$;

create or replace function app.management_identity_matches(
  p_payload jsonb, p_tag text, p_serial text
) returns boolean language plpgsql immutable set search_path = public, app as $$
declare
  tag_key text := app.real_equipment_identifier(p_tag);
  serial_key text := app.real_equipment_identifier(p_serial);
begin
  if tag_key in ('n/a', 'sem tag') then tag_key := null; end if;
  if serial_key in ('n/a', 'sem número', 'sem numero') then serial_key := null; end if;
  if tag_key is null and serial_key is null then return false; end if;
  return (tag_key is null or app.real_equipment_identifier(p_payload->>'tag') = tag_key)
    and (serial_key is null or app.real_equipment_identifier(coalesce(
      nullif(btrim(p_payload->>'serial'), ''), nullif(btrim(p_payload->>'numeroSerie'), ''),
      nullif(btrim(p_payload->>'numero_série'), ''), nullif(btrim(p_payload->>'numero_serie'), '')
    )) = serial_key);
end;
$$;

-- As prévias de retorno podem consultar chamados legados por identificador.
-- Mantemos as regras de destino e bloqueio, retirando apenas os marcadores da busca.
do $return_marker_guard$
declare
  routine regprocedure;
  definition text;
  old_filter constant text := 'not in (''-'', ''***'')';
  new_filter constant text := 'not in (''-'', ''#'', ''##'', ''*'', ''***'')';
begin
  foreach routine in array array[
    'public.preview_flux_return_destination(uuid,text,text)'::regprocedure,
    'public.preview_flux_computer_return(uuid,text,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(routine);
    if position(old_filter in definition) = 0 then
      raise exception 'A rotina % mudou; revise os marcadores antes de aplicar esta migração.', routine;
    end if;
    execute replace(definition, old_filter, new_filter);
  end loop;
end;
$return_marker_guard$;

-- Manutenção patrimonial com TAG ausente usa apenas o UUID escolhido no envio.
do $maintenance_identity_guard$
declare
  definition text := pg_get_functiondef('app.sync_flux_maintenance_to_inventory()'::regprocedure);
  old_guard constant text := 'if nullif(btrim(new.tag),'''') is null or btrim(new.tag) in (''-'',''***'') then';
  old_match constant text := 'where lower(btrim(tag)) = lower(btrim(new.tag))';
begin
  if position(old_guard in definition) = 0 or position(old_match in definition) = 0 then
    raise exception 'A sincronização Flux/Inventário mudou; revise a migração de marcadores.';
  end if;
  definition := replace(definition, old_guard,
    'if app.real_equipment_identifier(new.tag) is null and new.inventory_item_id is null then');
  definition := replace(definition, old_match,
    'where (new.inventory_item_id is not null and id = new.inventory_item_id) or '
    || '(app.real_equipment_identifier(new.tag) is not null and lower(btrim(tag)) = lower(btrim(new.tag)))');
  execute definition;
end;
$maintenance_identity_guard$;

-- Aquisições anteriores exigiam série real mesmo quando o equipamento não a
-- possui. A associação por TAG/série só acontece com um valor real; sem ambos,
-- a aquisição cria um novo registro e conserva o vínculo pelo UUID do Flux.
do $acquisition_identity_guard$
declare
  routine regprocedure;
  definition text;
  original text;
  source_newline text := substring('a
b' from 2 for length('a
b') - 2);
begin
  foreach routine in array array[
    'public.flux_preview_inventory_acquisition(uuid)'::regprocedure,
    'public.flux_complete_inventory_acquisition(uuid)'::regprocedure,
    'public.flux_preview_management_acquisition(uuid)'::regprocedure,
    'public.flux_complete_management_acquisition(uuid)'::regprocedure
  ] loop
    -- O editor SQL do navegador envia CRLF; pg_get_functiondef devolve LF.
    -- Igualar somente durante as substituições mantém a migração reproduzível.
    original := replace(pg_get_functiondef(routine), chr(10), source_newline);
    definition := replace(original,
      'norm_tag := nullif(lower(btrim(movement.tag)), '''');',
      'norm_tag := app.real_equipment_identifier(movement.tag);');
    definition := replace(definition,
      'norm_serial := nullif(lower(btrim(movement.serial)), '''');',
      'norm_serial := app.real_equipment_identifier(movement.serial);');
    definition := replace(definition,
      'if norm_tag in (''-'', ''***'') then norm_tag := null; end if;', '');
    definition := replace(definition,
      'if norm_serial is null or norm_serial in (''-'', ''***'') then
    return jsonb_build_object(''state'', ''invalid-identity'');
  end if;', '');
    definition := replace(definition,
      'if norm_serial is null or norm_serial in (''-'', ''***'', ''n/a'', ''sem número'', ''sem numero'') then
    return jsonb_build_object(''state'', ''invalid-identity'');
  end if;',
      'if norm_serial in (''n/a'', ''sem número'', ''sem numero'') then
    return jsonb_build_object(''state'', ''invalid-identity'');
  end if;');
    definition := replace(definition,
      'if norm_serial is null or norm_serial in (''-'', ''***'') then
    raise exception ''Informe um número de série válido antes de cadastrar no Inventário.'';
  end if;', '');
    definition := replace(definition,
      'if norm_serial is null or norm_serial in (''-'', ''***'', ''n/a'', ''sem número'', ''sem numero'') then
    raise exception ''Informe uma série válida antes de cadastrar na Gestão TI.'';
  end if;',
      'if norm_serial in (''n/a'', ''sem número'', ''sem numero'') then
    raise exception ''Informe uma série válida antes de cadastrar na Gestão TI.'';
  end if;');
    definition := replace(definition, 'hashtext(norm_serial)',
      'hashtext(coalesce(norm_serial, norm_tag, p_flux_item_id::text))');
    definition := replace(definition,
      '''management-serial:'' || norm_serial',
      '''management-serial:'' || coalesce(norm_serial, norm_tag, p_flux_item_id::text)');
    definition := replace(definition,
      'movement.serial, case when norm_tag is null then '''' else movement.tag end,',
      'movement.serial, movement.tag,');
    definition := replace(definition,
      '''Reserva '' || coalesce(nullif(btrim(movement.tag),''''),btrim(movement.serial))',
      '''Reserva '' || coalesce(norm_tag, norm_serial, p_flux_item_id::text)');
    if definition = original
      or position('norm_serial := app.real_equipment_identifier(movement.serial);' in definition) = 0
      or position('if norm_serial is null or norm_serial in (' in definition) > 0 then
      raise exception 'A rotina de aquisição % mudou; revise a migração de identidade.', routine;
    end if;
    execute replace(definition, chr(13) || chr(10), chr(10));
  end loop;
end;
$acquisition_identity_guard$;

create or replace function app.flux_peripheral_identity_value(p_value text)
returns text language sql immutable set search_path = pg_catalog as $$
  select case when lower(btrim(coalesce(p_value, ''))) not in
    ('', '-', '#', '##', '*', '***', '—', 'n/a', 's/n', 'sem tag', 'sem série', 'sem serie',
     'sem número', 'sem numero', 'não informado', 'não informada')
    then lower(btrim(p_value)) end;
$$;

do $peripheral_identity_guard$
declare
  routine regprocedure;
  definition text;
  original text;
  source_newline text := substring('a
b' from 2 for length('a
b') - 2);
begin
  foreach routine in array array[
    'app.guard_classified_inventory_peripheral()'::regprocedure,
    'public.flux_preview_peripheral_acquisition(uuid)'::regprocedure,
    'public.flux_complete_peripheral_acquisition(uuid,text)'::regprocedure
  ] loop
    original := replace(pg_get_functiondef(routine), chr(10), source_newline);
    definition := original;
    if routine = 'app.guard_classified_inventory_peripheral()'::regprocedure then
      definition := replace(definition,
        'if app.flux_peripheral_identity_value(new.serial) is null then
    raise exception ''Informe um número de série válido para o periférico.'';
  end if;', '');
      definition := replace(definition,
        'if nullif(btrim(new.tag), '''') is not null',
        'if app.flux_peripheral_identity_value(new.tag) is not null');
    elsif routine = 'public.flux_preview_peripheral_acquisition(uuid)'::regprocedure then
      definition := replace(definition,
        'if norm_serial is null then return jsonb_build_object(''state'', ''invalid-identity''); end if;', '');
      definition := replace(definition,
        'if app.flux_peripheral_identity_value(candidate.serial) is distinct from norm_serial',
        'if (norm_serial is not null and app.flux_peripheral_identity_value(candidate.serial) is distinct from norm_serial)');
    else
      definition := replace(definition,
        'hashtext(app.flux_peripheral_identity_value(movement.serial))',
        'hashtext(coalesce(app.flux_peripheral_identity_value(movement.serial),
          app.flux_peripheral_identity_value(movement.tag), p_flux_item_id::text))');
      definition := replace(definition,
        'case when app.flux_peripheral_identity_value(movement.tag) is null then '''' else upper(btrim(movement.tag)) end,',
        'movement.tag,');
    end if;
    if definition = original then
      raise exception 'A rotina de periféricos % mudou; revise a migração de identidade.', routine;
    end if;
    execute replace(definition, chr(13) || chr(10), chr(10));
  end loop;
end;
$peripheral_identity_guard$;

-- O vínculo explícito usa o UUID; duas grafias de ausência não constituem
-- divergência de TAG ou série entre o Flux e o módulo de origem.
do $source_identity_guard$
declare
  original text := pg_get_functiondef('app.validate_flux_source_identity()'::regprocedure);
  definition text;
begin
  definition := replace(original,
    'nullif(lower(btrim(coalesce(origin_tag, ''''))), '''')',
    'app.real_equipment_identifier(origin_tag)');
  definition := replace(definition,
    'nullif(lower(btrim(coalesce(new.tag, ''''))), '''')',
    'app.real_equipment_identifier(new.tag)');
  definition := replace(definition,
    'nullif(lower(btrim(coalesce(origin_serial, ''''))), '''')',
    'app.real_equipment_identifier(origin_serial)');
  definition := replace(definition,
    'nullif(lower(btrim(coalesce(new.serial, ''''))), '''')',
    'app.real_equipment_identifier(new.serial)');
  definition := replace(definition,
    'lower(btrim(coalesce(canonical_tag, ''''))) <> lower(btrim(new.tag))',
    'app.real_equipment_identifier(canonical_tag) is distinct from app.real_equipment_identifier(new.tag)');
  definition := replace(definition,
    'lower(btrim(coalesce(canonical_serial, ''''))) <> lower(btrim(new.serial))',
    'app.real_equipment_identifier(canonical_serial) is distinct from app.real_equipment_identifier(new.serial)');
  if definition = original
    or position('app.real_equipment_identifier(origin_tag)' in definition) = 0
    or position('app.real_equipment_identifier(canonical_serial)' in definition) = 0 then
    raise exception 'A validação de vínculo do Flux mudou; revise a migração de identidade.';
  end if;
  execute definition;
end;
$source_identity_guard$;

commit;
