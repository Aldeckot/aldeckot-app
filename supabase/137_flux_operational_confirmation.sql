-- Flux: confirmação logística separada do cadastro e do atendimento técnico.
-- Aplicar após 136. Não altera registros históricos.
-- Reversão: revogar a função; preservar os eventos já confirmados.
begin;

-- O registro pendente não possui recebimento. A validação do nome passa para
-- a confirmação final, sem inventar uma pessoa ou uma data no cadastro.
alter table public.flux_items alter column receiver_responsible drop not null;

create table public.flux_operational_confirmations (
  request_id uuid primary key,
  flux_item_id uuid not null references public.flux_items(id) on delete restrict,
  previous_status text not null,
  next_status text not null check (next_status in ('Em Trânsito', 'Recebido', 'Entregue')),
  occurred_at timestamptz,
  responsible text,
  payload_hash text not null,
  event_id uuid not null references public.equipment_events(id) on delete restrict,
  actor_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (flux_item_id, next_status)
);
alter table public.flux_operational_confirmations enable row level security;
revoke all on public.flux_operational_confirmations from public, anon, authenticated;

create function app.guard_new_flux_send_pending()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.movement = 'Envio' and (new.status <> 'Pendente'
    or new.received_date is not null
    or nullif(btrim(new.receiver_responsible), '') is not null) then
    raise exception 'Um novo envio começa pendente e sem dados de recebimento.';
  end if;
  return new;
end;
$$;
create trigger flux_send_starts_pending before insert on public.flux_items
  for each row execute function app.guard_new_flux_send_pending();

create or replace function public.flux_confirm_operation(
  p_flux_item_id uuid, p_expected_updated_at timestamptz, p_request_id uuid,
  p_next_status text, p_occurred_at timestamptz default null,
  p_responsible text default null
) returns public.flux_items language plpgsql security definer
set search_path = public, app, pg_temp as $$
declare
  movement public.flux_items%rowtype;
  prior public.flux_operational_confirmations%rowtype;
  event_key uuid;
  previous_status text;
  digest text := md5(concat_ws('|', p_flux_item_id, p_next_status,
    p_occurred_at, btrim(coalesce(p_responsible, ''))));
  event_date date;
begin
  if auth.uid() is null or p_flux_item_id is null or p_request_id is null
    or p_expected_updated_at is null then
    raise exception 'Movimentação ou confirmação inválida.';
  end if;
  perform pg_advisory_xact_lock(hashtext('flux-confirm-operation'), hashtext(p_flux_item_id::text));
  select * into prior from public.flux_operational_confirmations
    where request_id = p_request_id for update;
  if found then
    if prior.flux_item_id <> p_flux_item_id or prior.payload_hash <> digest
      or prior.actor_id <> auth.uid() then
      raise exception 'Esta confirmação já foi utilizada com outros dados.';
    end if;
    select * into movement from public.flux_items where id = prior.flux_item_id;
    return movement;
  end if;
  select * into movement from public.flux_items where id = p_flux_item_id for update;
  if not found then raise exception 'Movimentação não encontrada.'; end if;
  if not coalesce(app.can_manage_module_table(movement.table_id, 'flux', 'update'), false) then
    raise exception 'Sem permissão para confirmar esta movimentação.';
  end if;
  if movement.updated_at is distinct from p_expected_updated_at then
    raise exception 'A movimentação mudou. Reabra os detalhes antes de confirmar.';
  end if;
  if movement.status not in ('Pendente', 'Em Trânsito') then
    raise exception 'Esta movimentação já foi confirmada.';
  end if;
  if p_next_status = 'Em Trânsito' then
    if movement.status <> 'Pendente' or p_occurred_at is not null
      or nullif(btrim(coalesce(p_responsible, '')), '') is not null then
      raise exception 'Em trânsito não possui data nem responsável pelo recebimento.';
    end if;
  elsif (movement.movement = 'Envio' and p_next_status <> 'Entregue')
    or (movement.movement = 'Recebimento' and p_next_status <> 'Recebido') then
    raise exception 'O status final não corresponde ao tipo de movimentação.';
  elsif p_occurred_at is null or nullif(btrim(coalesce(p_responsible, '')), '') is null
    or char_length(btrim(p_responsible)) > 160
    or p_occurred_at > now() then
    raise exception 'Informe uma data já ocorrida e o responsável pelo recebimento.';
  else
    event_date := (p_occurred_at at time zone 'America/Sao_Paulo')::date;
    if event_date < movement.send_date then
      raise exception 'A confirmação não pode anteceder a data de envio.';
    end if;
  end if;
  if exists (select 1 from public.flux_operational_confirmations
    where flux_item_id = p_flux_item_id and next_status = p_next_status) then
    raise exception 'Esta etapa já foi confirmada para a movimentação.';
  end if;
  previous_status := movement.status;
  update public.flux_items set
    status = p_next_status,
    received_date = case when p_next_status = 'Em Trânsito' then received_date else event_date end,
    receiver_responsible = case when p_next_status = 'Em Trânsito'
      then receiver_responsible else btrim(p_responsible) end,
    delivered_at = case when p_next_status = 'Entregue' then p_occurred_at else delivered_at end,
    delivered_by = case when p_next_status = 'Entregue'
      then btrim(p_responsible) else delivered_by end,
    received_at = case when p_next_status = 'Recebido' then p_occurred_at else received_at end
    where id = p_flux_item_id returning * into movement;
  insert into public.equipment_events
    (source_module, source_event_key, source_id, inventory_item_id, action,
     previous_status, new_status, origin_location, destination_location,
     reason, affected_modules, metadata, actor_id)
  values ('flux', 'operation:' || p_request_id::text, movement.id,
    movement.inventory_item_id, 'Confirmação logística', previous_status,
    p_next_status, movement.sender_company, movement.destination_company,
    movement.reason, '["flux"]'::jsonb,
    jsonb_build_object('requestId', p_request_id, 'movement', movement.movement,
      'occurredAt', p_occurred_at, 'responsible', p_responsible,
      'technicalStatusUnchanged', true), auth.uid()) returning id into event_key;
  insert into public.flux_item_logs(flux_item_id, action, message, event_id)
    values (movement.id, 'update', left(format('Status logístico: %s → %s%s.',
      previous_status, p_next_status,
      case when p_responsible is null then '' else ' · Confirmado por ' || btrim(p_responsible) end), 500), event_key);
  insert into public.flux_operational_confirmations
    (request_id, flux_item_id, previous_status, next_status, occurred_at,
     responsible, payload_hash, event_id, actor_id)
  values (p_request_id, movement.id, previous_status, p_next_status,
    p_occurred_at, nullif(btrim(p_responsible), ''), digest, event_key, auth.uid());
  return movement;
end;
$$;
revoke all on function public.flux_confirm_operation(uuid,timestamptz,uuid,text,timestamptz,text)
  from public, anon;
grant execute on function public.flux_confirm_operation(uuid,timestamptz,uuid,text,timestamptz,text)
  to authenticated;
commit;
