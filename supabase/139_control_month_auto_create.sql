-- Agrupamento mensal automático para os gatilhos técnicos existentes.
-- Aplicar após 138. Não cria tabelas físicas nem reclassifica itens antigos.
-- Reversão: remover os três gatilhos e as duas funções deste arquivo.
begin;

-- Identidade persistente para equipamentos registrados apenas no Flux.
alter table public.control_items add column flux_equipment_uid uuid;
create unique index control_items_flux_equipment_uid_unique
  on public.control_items(flux_equipment_uid)
  where flux_equipment_uid is not null;

create function app.ensure_control_month()
returns uuid language plpgsql security definer
set search_path = public, app, pg_temp as $$
declare
  month_name text := app.current_control_maintenance_table_name();
  month_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('control-month'), hashtext(month_name));
  select id into month_id from public.module_tables
    where module = 'control' and name = month_name limit 1;
  if month_id is not null then return month_id; end if;
  if auth.uid() is null or not coalesce(app.can_manage_module('control', 'create'), false) then
    raise exception 'Sem permissão para criar o período mensal do Controle TI.';
  end if;
  insert into public.module_tables(module, name, icon)
    values ('control', month_name, '🔧')
    on conflict (module, name) do nothing;
  select id into month_id from public.module_tables
    where module = 'control' and name = month_name limit 1;
  if month_id is null then raise exception 'Não foi possível criar o período mensal do Controle TI.'; end if;
  return month_id;
end;
$$;
revoke all on function app.ensure_control_month() from public, anon, authenticated;

create function app.ensure_control_month_for_source()
returns trigger language plpgsql security definer
set search_path = public, app, pg_temp as $$
declare
  technical_change boolean := false;
  prior_status text;
  prior_situation text;
  prior_reason text;
  source_tag text;
  source_serial text;
begin
  if tg_op = 'UPDATE' then
    if tg_table_name = 'inventory_items' then
      prior_status := old.status;
      prior_situation := old.situation;
    elsif tg_table_name = 'module_records' then
      prior_status := old.payload->>'status';
      prior_situation := old.payload->>'situation';
    elsif tg_table_name = 'flux_items' then
      prior_reason := old.reason;
    end if;
  end if;
  if tg_table_name = 'inventory_items' then
    technical_change := (new.status in ('Manutenção', 'Defeito')
      and prior_status is distinct from new.status)
      or (new.situation = 'Verificando'
        and prior_situation is distinct from new.situation);
  elsif tg_table_name = 'module_records' then
    if not exists (select 1 from public.module_tables
      where id = new.table_id and module = 'management') then return new; end if;
    technical_change := (new.payload->>'status' in ('Manutenção', 'Defeito')
      and prior_status is distinct from new.payload->>'status')
      or (new.payload->>'situation' = 'Verificando'
        and prior_situation is distinct from new.payload->>'situation');
  elsif tg_table_name = 'flux_items' then
    technical_change := (new.reason in ('Defeito', 'Verificando')
      or (new.reason = 'Manutenção' and new.movement = 'Envio'))
      and prior_reason is distinct from new.reason;
  end if;
  -- Um atendimento ainda aberto mantém seu período original.
  if technical_change then
    if tg_table_name = 'inventory_items' then
      if exists (select 1 from public.control_items c
        where c.inventory_item_id = new.id
          and c.status in ('Em manutenção', 'Aguardando avaliação', 'Em sala')) then
        technical_change := false;
      end if;
    elsif tg_table_name = 'module_records' then
      if exists (select 1 from public.control_items c
        where c.management_record_id = new.id
          and c.status in ('Em manutenção', 'Aguardando avaliação', 'Em sala')) then
        technical_change := false;
      end if;
    elsif tg_table_name = 'flux_items' then
      if exists (select 1 from public.control_items c where
        ((new.source_module = 'inventory' and c.inventory_item_id = new.source_record_id)
          or (new.source_module = 'management' and c.management_record_id = new.source_record_id)
          or (new.source_module is distinct from 'inventory'
            and new.source_module is distinct from 'management'
            and c.flux_equipment_uid = new.equipment_uid))
        and c.status in ('Em manutenção', 'Aguardando avaliação', 'Em sala')) then
        technical_change := false;
      end if;
    end if;
  end if;
  if technical_change then
    if tg_table_name = 'inventory_items' then
      source_tag := app.flux_peripheral_identity_value(new.tag);
      source_serial := app.flux_peripheral_identity_value(new.serial);
    elsif tg_table_name = 'module_records' then
      source_tag := app.flux_peripheral_identity_value(new.payload->>'tag');
      source_serial := app.flux_peripheral_identity_value(coalesce(
        new.payload->>'serial', new.payload->>'numeroSerie'));
    else
      source_tag := app.flux_peripheral_identity_value(new.tag);
      source_serial := app.flux_peripheral_identity_value(new.serial);
    end if;
    -- Identidade complementar só evita a criação do mês; a rotina técnica
    -- ainda valida conflitos de TAG/série antes de associar a OS.
    if exists (select 1 from public.control_items c
      where c.status in ('Em manutenção', 'Aguardando avaliação', 'Em sala')
        and ((source_tag is not null and app.flux_peripheral_identity_value(c.tag) = source_tag)
          or (source_serial is not null and app.flux_peripheral_identity_value(c.serial) = source_serial))) then
      technical_change := false;
    end if;
  end if;
  if technical_change then perform app.ensure_control_month(); end if;
  return new;
end;
$$;
revoke all on function app.ensure_control_month_for_source() from public, anon, authenticated;

create trigger a_control_month_inventory
  before insert or update of status, situation on public.inventory_items
  for each row execute function app.ensure_control_month_for_source();
create trigger a_control_month_management
  before insert or update of payload on public.module_records
  for each row execute function app.ensure_control_month_for_source();
create trigger a_control_month_flux
  before insert or update of reason on public.flux_items
  for each row execute function app.ensure_control_month_for_source();
commit;
