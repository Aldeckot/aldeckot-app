-- A prévia do Flux aceita manutenção de equipamento sem vínculo persistente.
-- O gatilho 143 registra a OS própria na mesma transação da movimentação.
begin;
create or replace function public.flux_preview_movement(
  p_table_id uuid, p_existing_id uuid, p_payload jsonb
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  previous public.flux_items%rowtype;
  origin_module text := nullif(p_payload->>'source_module', '');
  origin_id uuid := nullif(p_payload->>'source_record_id', '')::uuid;
  origin_table uuid;
  origin_status text;
  origin_location text;
  origin_equipment text;
  origin_tag text;
  origin_serial text;
  origin_updated timestamptz;
  control_id uuid;
  control_updated timestamptz;
  control_count integer;
  linked_maintenance boolean;
  review_token text;
begin
  if auth.uid() is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' or
     p_payload->>'table_id' is distinct from p_table_id::text or
     not coalesce(app.can_manage_module_table(p_table_id, 'flux',
       case when p_existing_id is null then 'create' else 'update' end), false) then
    raise exception 'Sem permissão ou dados inválidos para revisar a movimentação.';
  end if;
  if p_existing_id is not null then
    select * into previous from public.flux_items where id = p_existing_id and table_id = p_table_id;
    if not found then raise exception 'Movimentação alterada ou não encontrada. Reabra o formulário.'; end if;
    if exists (select 1 from public.flux_reviewed_movements
      where flux_item_id = p_existing_id and reversed_event_id is not null) then
      raise exception 'Movimentação estornada é histórica e não pode ser editada.';
    end if;
  end if;
  if (origin_module is null) is distinct from (origin_id is null) then
    raise exception 'Selecione novamente o equipamento de origem.';
  end if;
  if origin_module = 'inventory' then
    select i.table_id, i.status, i.location, i.equipment, i.tag, i.serial, i.updated_at
      into origin_table, origin_status, origin_location, origin_equipment,
        origin_tag, origin_serial, origin_updated
      from public.inventory_items i where i.id = origin_id;
  elsif origin_module = 'management' then
    select r.table_id, r.payload->>'status',
      coalesce(r.payload->>'location', r.payload->>'area', ''),
      coalesce(r.payload->>'equipment', r.payload->>'name', ''),
      r.payload->>'tag', coalesce(r.payload->>'serial', r.payload->>'numeroSerie'), r.updated_at
      into origin_table, origin_status, origin_location, origin_equipment,
        origin_tag, origin_serial, origin_updated
      from public.module_records r join public.module_tables t on t.id = r.table_id
      where r.id = origin_id and t.module = 'management';
  elsif origin_module = 'control' then
    select c.table_id, c.status, c.sector, c.equipment, c.tag, c.serial, c.updated_at
      into origin_table, origin_status, origin_location, origin_equipment,
        origin_tag, origin_serial, origin_updated
      from public.control_items c where c.id = origin_id;
  elsif origin_module = 'flux' then
    select f.table_id, f.status, f.destination_company, f.equipment, f.tag, f.serial, f.updated_at
      into origin_table, origin_status, origin_location, origin_equipment,
        origin_tag, origin_serial, origin_updated
      from public.flux_items f where f.id = origin_id and f.id is distinct from p_existing_id;
  elsif origin_module is not null then
    raise exception 'Módulo de origem inválido.';
  end if;
  if origin_module is not null and origin_table is null then
    raise exception 'Equipamento de origem não encontrado. Pesquise novamente.';
  end if;
  if origin_module is not null and (
      lower(btrim(coalesce(origin_tag, ''))) is distinct from lower(btrim(coalesce(p_payload->>'tag', ''))) or
      lower(btrim(coalesce(origin_serial, ''))) is distinct from lower(btrim(coalesce(p_payload->>'serial', '')))) then
    raise exception 'A TAG ou série mudou na origem. Pesquise novamente e revise a movimentação.';
  end if;
  linked_maintenance := p_payload->>'movement' = 'Envio' and p_payload->>'reason' = 'Manutenção';
  -- Uma manutenção sem vínculo abre acompanhamento próprio no Controle TI
  -- pelo gatilho técnico da migração 143, preservando a revisão transacional.
  if linked_maintenance and origin_module in ('inventory', 'management') then
    if nullif(btrim(coalesce(p_payload->>'tag', '')), '') is null or
       nullif(btrim(coalesce(p_payload->>'serial', '')), '') is null or
       btrim(p_payload->>'tag') in ('-', '***') or
       btrim(p_payload->>'serial') in ('-', '***') then
      raise exception 'Informe TAG e número de série reais antes do envio para manutenção.';
    end if;
    if not coalesce(app.can_manage_module_table(origin_table, origin_module, 'update'), false) then
      raise exception 'Sem permissão para alterar o equipamento no módulo de origem.';
    end if;
    if lower(btrim(coalesce(origin_status, ''))) = 'inativo' then
      raise exception 'Equipamento inativo na origem. Revise antes de enviar para manutenção.';
    end if;
    select count(*) into control_count
      from public.control_items c where
        (origin_module = 'inventory' and c.inventory_item_id = origin_id) or
        (origin_module = 'management' and c.management_record_id = origin_id) or
        lower(btrim(coalesce(c.tag, ''))) = lower(btrim(p_payload->>'tag')) or
        lower(btrim(coalesce(c.serial, ''))) = lower(btrim(p_payload->>'serial'));
    if control_count > 1 then
      raise exception 'Identidade ambígua no Controle TI. Revise os vínculos antes de continuar.';
    end if;
    select c.id, c.updated_at into control_id, control_updated from public.control_items c where
        (origin_module = 'inventory' and c.inventory_item_id = origin_id) or
        (origin_module = 'management' and c.management_record_id = origin_id) or
        lower(btrim(coalesce(c.tag, ''))) = lower(btrim(p_payload->>'tag')) or
        lower(btrim(coalesce(c.serial, ''))) = lower(btrim(p_payload->>'serial'))
      limit 1;
    if not coalesce(app.can_manage_module('control',
      case when control_id is null then 'create' else 'update' end), false) then
      raise exception 'Sem permissão para registrar o chamado no Controle TI.';
    end if;
  end if;
  review_token := md5(p_table_id::text || ':' || coalesce(p_existing_id::text, '') || ':' ||
    p_payload::text || ':' || coalesce(origin_updated::text, '') || ':' ||
    coalesce(previous.updated_at::text, '') || ':' ||
    coalesce(control_id::text, '') || ':' || coalesce(control_updated::text, ''));
  return jsonb_build_object(
    'token', review_token, 'sourceModule', origin_module, 'sourceRecordId', origin_id,
    'sourceEquipment', origin_equipment, 'sourceStatus', origin_status,
    'sourceLocation', origin_location, 'sourceUpdatedAt', origin_updated,
    'controlItemId', control_id, 'controlAction', case when control_id is null then 'Criar' else 'Atualizar' end,
    'newSourceStatus', case when linked_maintenance and origin_module in ('inventory', 'management')
      then 'Manutenção' else origin_status end,
    'linkedMaintenance', linked_maintenance and origin_module in ('inventory', 'management'),
    'existingUpdatedAt', previous.updated_at
  );
end; $$;
commit;
