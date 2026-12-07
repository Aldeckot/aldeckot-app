-- Classificação técnica nasce no salvamento do Flux, sem alterar o estado logístico.
-- Não reconcilia movimentações históricas. Reversão: remover o gatilho e a função;
-- preservar atendimentos e eventos já criados.
begin;

alter table public.flux_items drop constraint if exists flux_items_reason_check;
alter table public.flux_items add constraint flux_items_reason_check check
  (reason in ('Manutenção', 'Defeito', 'Verificando', 'Troca', 'Aquisição',
    'Transferência', 'Substituição'));

create function app.sync_flux_technical_classification()
returns trigger language plpgsql security definer
set search_path = public, app, pg_temp as $$
declare
  origin_inventory public.inventory_items%rowtype;
  origin_management public.module_records%rowtype;
  technical_case public.control_items%rowtype;
  target_table public.module_tables%rowtype;
  tag_key text := app.flux_peripheral_identity_value(new.tag);
  serial_key text := app.flux_peripheral_identity_value(new.serial);
  origin_tag text;
  origin_serial text;
  previous_classification text;
  case_id uuid;
  event_id uuid := gen_random_uuid();
  affected jsonb := '["flux","control"]'::jsonb;
begin
  -- A manutenção vinculada já é processada pelas rotinas transacionais 072/075.
  if new.reason = 'Manutenção' and (new.movement <> 'Envio'
    or new.source_module in ('inventory', 'management')) then return new; end if;
  if new.reason not in ('Manutenção', 'Defeito', 'Verificando') then return new; end if;
  if tg_op = 'UPDATE' and old.reason is not distinct from new.reason
    and old.source_module is not distinct from new.source_module
    and old.source_record_id is not distinct from new.source_record_id then
    return new;
  end if;
  if auth.uid() is null or not coalesce(app.can_manage_module('control', 'create'), false) then
    raise exception 'Sem permissão para abrir acompanhamento técnico no Controle TI.';
  end if;
  perform pg_advisory_xact_lock(hashtext('flux-technical'),
    hashtext(coalesce(new.equipment_uid::text, new.id::text)));
  perform set_config('app.flux_technical_sync', new.id::text, true);

  if new.source_module = 'inventory' or new.inventory_item_id is not null then
    if new.source_module is distinct from 'inventory'
      or new.source_record_id is distinct from new.inventory_item_id then
      raise exception 'O vínculo do Flux com o Inventário está inconsistente.';
    end if;
    select * into origin_inventory from public.inventory_items
      where id = new.source_record_id for update;
    if not found then raise exception 'Equipamento do Inventário não encontrado.'; end if;
    if not coalesce(app.can_manage_module_table(origin_inventory.table_id, 'inventory', 'update'), false) then
      raise exception 'Sem permissão para atualizar o equipamento no Inventário.';
    end if;
    perform app.resolve_inventory_item_id(origin_inventory.id, new.tag, new.serial);
    origin_tag := app.flux_peripheral_identity_value(origin_inventory.tag);
    origin_serial := app.flux_peripheral_identity_value(origin_inventory.serial);
    if (tag_key is not null and origin_tag is distinct from tag_key)
      or (serial_key is not null and origin_serial is distinct from serial_key) then
      raise exception 'TAG ou série diverge do equipamento vinculado no Inventário.';
    end if;
    previous_classification := case when new.reason = 'Defeito'
      then origin_inventory.status else origin_inventory.situation end;
    if new.reason = 'Defeito' then
      update public.inventory_items set status = 'Defeito'
        where id = origin_inventory.id and status is distinct from 'Defeito';
      perform app.sync_inventory_maintenance_to_control(origin_inventory.id);
    else
      if origin_inventory.situation is distinct from 'Verificando' then
        perform public.start_inventory_verification(origin_inventory.id,
          format('Verificação iniciada pela movimentação %s no Flux.', new.id),
          event_id, origin_inventory.updated_at);
      end if;
    end if;
    select c.id into case_id from public.control_items c
      where (new.reason = 'Defeito' and c.inventory_item_id = origin_inventory.id
          and c.followup_kind = 'maintenance')
        or (new.reason = 'Verificando'
          and (c.verification_inventory_item_id = origin_inventory.id
            or c.inventory_item_id = origin_inventory.id)
          and c.status in ('Aguardando avaliação', 'Em manutenção', 'Em sala'))
      order by c.updated_at desc limit 1;
    affected := '["flux","inventory","control"]'::jsonb;
  elsif new.source_module = 'management' then
    select r.* into origin_management from public.module_records r
      join public.module_tables t on t.id = r.table_id and t.module = 'management'
      where r.id = new.source_record_id for update of r;
    if not found then raise exception 'Equipamento da Gestão TI não encontrado.'; end if;
    if not coalesce(app.can_manage_module_table(origin_management.table_id, 'management', 'update'), false) then
      raise exception 'Sem permissão para atualizar o equipamento na Gestão TI.';
    end if;
    origin_tag := app.flux_peripheral_identity_value(origin_management.payload->>'tag');
    origin_serial := app.flux_peripheral_identity_value(coalesce(
      origin_management.payload->>'serial', origin_management.payload->>'numeroSerie'));
    if (tag_key is not null and origin_tag is distinct from tag_key)
      or (serial_key is not null and origin_serial is distinct from serial_key) then
      raise exception 'TAG ou série diverge do equipamento vinculado na Gestão TI.';
    end if;
    previous_classification := origin_management.payload ->>
      (case when new.reason = 'Defeito' then 'status' else 'situation' end);
    if new.reason = 'Defeito' then
      update public.module_records set payload = jsonb_set(payload, '{status}', '"Defeito"'::jsonb, true)
        where id = origin_management.id and payload->>'status' is distinct from 'Defeito';
      perform app.sync_management_record_to_control(origin_management.id,
        (select payload from public.module_records where id = origin_management.id));
    else
      update public.module_records set payload = jsonb_set(payload, '{situation}', '"Verificando"'::jsonb, true)
        where id = origin_management.id and payload->>'situation' is distinct from 'Verificando';
      if origin_management.management_computer_id is not null then
        perform app.sync_technical_verification('management', origin_management.management_computer_id, null);
      else
        -- Periféricos da Gestão TI não têm management_computer_id; usam o
        -- vínculo persistente do próprio registro, sem criar computador falso.
        select * into technical_case from app.maintenance_control_items c
          where c.management_record_id = origin_management.id
          order by c.updated_at desc limit 1 for update;
        if found then
          if technical_case.status in ('Manutenção concluída', 'Verificação concluída', 'Cancelado') then
            update public.control_items set status = 'Aguardando avaliação',
              table_id = app.ensure_control_month() where id = technical_case.id;
          end if;
          case_id := technical_case.id;
        else
          select * into target_table from public.module_tables
            where id = app.ensure_control_month();
          insert into public.control_items(table_id, management_record_id,
            equipment, model, brand, tag, serial, status, entry_date, notes)
          values (target_table.id, origin_management.id,
            coalesce(nullif(origin_management.payload->>'equipment', ''), new.equipment),
            coalesce(nullif(origin_management.payload->>'model', ''), 'Não informado'),
            coalesce(origin_management.payload->>'brand', new.brand), new.tag, new.serial,
            'Aguardando avaliação', timezone('America/Sao_Paulo', now())::date,
            'Acompanhamento técnico iniciado pelo Flux para equipamento da Gestão TI.')
          returning id into case_id;
        end if;
      end if;
    end if;
    if case_id is null then select c.id into case_id from public.control_items c
      where (new.reason = 'Defeito' and c.management_record_id = origin_management.id
          and c.followup_kind = 'maintenance')
        or (new.reason = 'Verificando'
          and (c.verification_computer_id = origin_management.management_computer_id
            or c.management_record_id = origin_management.id)
          and c.status in ('Aguardando avaliação', 'Em manutenção', 'Em sala'))
      order by c.updated_at desc limit 1; end if;
    affected := '["flux","management","control"]'::jsonb;
  elsif new.source_module is null or new.source_module = 'flux' then
    if new.equipment_uid is null then raise exception 'Identidade física do Flux indisponível.'; end if;
    if exists (select 1 from public.inventory_items i where
        (tag_key is not null and app.flux_peripheral_identity_value(i.tag) = tag_key)
        or (serial_key is not null and app.flux_peripheral_identity_value(i.serial) = serial_key))
      or exists (select 1 from public.module_records r
        join public.module_tables t on t.id = r.table_id and t.module = 'management'
        where (tag_key is not null and app.flux_peripheral_identity_value(r.payload->>'tag') = tag_key)
          or (serial_key is not null and app.flux_peripheral_identity_value(coalesce(
            r.payload->>'serial', r.payload->>'numeroSerie')) = serial_key)) then
      raise exception 'A identidade já existe em outro módulo. Selecione o equipamento de origem antes de abrir a OS.';
    end if;
    select * into technical_case from public.control_items
      where flux_equipment_uid = new.equipment_uid for update;
    if found then
      if (tag_key is not null and app.flux_peripheral_identity_value(technical_case.tag) is distinct from tag_key)
        or (serial_key is not null and app.flux_peripheral_identity_value(technical_case.serial) is distinct from serial_key) then
        raise exception 'A identidade física da OS diverge da movimentação do Flux.';
      end if;
      if technical_case.status in ('Manutenção concluída', 'Verificação concluída', 'Cancelado') then
        update public.control_items set status = case when new.reason = 'Verificando'
          then 'Aguardando avaliação' else 'Em manutenção' end,
          table_id = app.ensure_control_month() where id = technical_case.id;
      elsif new.reason in ('Defeito', 'Manutenção')
        and technical_case.status <> 'Em manutenção' then
        update public.control_items set status = 'Em manutenção'
          where id = technical_case.id;
      end if;
      case_id := technical_case.id;
    else
      if exists (select 1 from public.control_items c where
          (tag_key is not null and app.flux_peripheral_identity_value(c.tag) = tag_key)
          or (serial_key is not null and app.flux_peripheral_identity_value(c.serial) = serial_key)) then
        raise exception 'Há uma OS com essa TAG ou série sem vínculo seguro ao Flux. Vincule a origem antes de continuar.';
      end if;
      select * into target_table from public.module_tables
        where id = app.ensure_control_month();
      insert into public.control_items(table_id, flux_equipment_uid,
        equipment, model, brand, tag, serial, status, entry_date, notes)
      values (target_table.id, new.equipment_uid, new.equipment,
        coalesce(nullif(btrim(new.model), ''), 'Não informado'), new.brand,
        new.tag, new.serial, case when new.reason = 'Verificando'
          then 'Aguardando avaliação' else 'Em manutenção' end,
        timezone('America/Sao_Paulo', now())::date,
        'Atendimento técnico originado por movimentação no Flux.')
      returning id into case_id;
    end if;
  else
    raise exception 'Escolha uma origem válida para esta classificação técnica.';
  end if;

  if case_id is null then
    raise exception 'A OS correspondente não foi confirmada. Nenhuma alteração foi salva.';
  end if;
  insert into public.equipment_events(id, source_module, source_event_key, source_id,
    inventory_item_id, action, previous_status, new_status, reason,
    affected_modules, metadata, actor_id)
  values (event_id, 'flux', 'technical-reason:' || event_id::text, new.id,
    new.inventory_item_id, 'Classificação técnica do Flux', previous_classification,
    new.reason, 'Acompanhamento técnico iniciado pelo Flux', affected,
    jsonb_build_object('fluxItemId', new.id, 'controlItemId', case_id,
      'sourceModule', new.source_module, 'sourceRecordId', new.source_record_id,
      'tag', new.tag, 'serial', new.serial, 'movement', new.movement), auth.uid());
  insert into public.flux_item_logs(flux_item_id, action, message, event_id)
    values (new.id, case when tg_op = 'INSERT' then 'create' else 'update' end,
      left(format('Classificação %s registrada no Controle TI (OS %s).',
      new.reason, case_id), 500), event_id);
  insert into public.control_item_logs(control_item_id, action, message, event_id)
    values (case_id, 'update', left(format(
      'Flux %s: classificação %s; movimentação %s.',
      new.id, new.reason, new.movement), 500), event_id);
  perform set_config('app.flux_technical_sync', '', true);
  return new;
end;
$$;
revoke all on function app.sync_flux_technical_classification() from public, anon, authenticated;
create trigger flux_technical_classification_sync
  after insert or update of reason, source_module, source_record_id, inventory_item_id
  on public.flux_items for each row execute function app.sync_flux_technical_classification();
commit;
