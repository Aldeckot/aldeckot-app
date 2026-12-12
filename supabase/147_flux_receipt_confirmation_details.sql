-- Dados próprios do recebimento confirmado. Aplicar após 146 no banco de testes.
-- A confirmação logística da 137 e estes detalhes são uma única transação.
begin;

alter table public.flux_items
  add column if not exists receipt_carrier text not null default '',
  add column if not exists receipt_reason text not null default '',
  add column if not exists receipt_condition text not null default '';
alter table public.flux_items
  add constraint flux_receipt_carrier_length check (char_length(receipt_carrier) <= 160),
  add constraint flux_receipt_reason_length check (char_length(receipt_reason) <= 500),
  add constraint flux_receipt_condition_length check (char_length(receipt_condition) <= 160);
alter table public.flux_operational_confirmations
  add column if not exists details_hash text;

create or replace function public.flux_confirm_receipt_details(
  p_flux_item_id uuid, p_expected_updated_at timestamptz, p_request_id uuid,
  p_occurred_at timestamptz, p_responsible text, p_carrier text,
  p_reason text, p_condition text
) returns public.flux_items language plpgsql security definer
set search_path = public, app, pg_temp as $$
declare
  prior public.flux_operational_confirmations%rowtype;
  saved public.flux_items%rowtype;
  carrier_text text := btrim(coalesce(p_carrier, ''));
  reason_text text := btrim(coalesce(p_reason, ''));
  condition_text text := btrim(coalesce(p_condition, ''));
  digest text;
begin
  if auth.uid() is null or p_flux_item_id is null or p_request_id is null
    or p_expected_updated_at is null or p_occurred_at is null
    or char_length(carrier_text) > 160
    or char_length(reason_text) not between 5 and 500
    or char_length(condition_text) not between 3 and 160 then
    raise exception 'Informe data, responsável, motivo e condição do recebimento.';
  end if;
  digest := md5(concat_ws('|', p_flux_item_id, p_expected_updated_at,
    p_occurred_at, btrim(coalesce(p_responsible, '')), carrier_text,
    reason_text, condition_text));
  perform pg_advisory_xact_lock(hashtext('flux-confirm-operation'), hashtext(p_flux_item_id::text));
  select * into prior from public.flux_operational_confirmations
    where request_id = p_request_id for update;
  if found then
    if prior.flux_item_id <> p_flux_item_id or prior.actor_id <> auth.uid()
      or prior.next_status <> 'Recebido' or prior.details_hash is distinct from digest then
      raise exception 'Esta confirmação já foi utilizada com outros dados.';
    end if;
    select * into saved from public.flux_items where id = p_flux_item_id;
    if not found then raise exception 'Recebimento confirmado não encontrado.'; end if;
    return saved;
  end if;

  saved := public.flux_confirm_operation(p_flux_item_id, p_expected_updated_at,
    p_request_id, 'Recebido', p_occurred_at, p_responsible);
  update public.flux_items set receipt_carrier = carrier_text,
    receipt_reason = reason_text, receipt_condition = condition_text
    where id = p_flux_item_id returning * into saved;
  update public.flux_operational_confirmations set details_hash = digest
    where request_id = p_request_id and flux_item_id = p_flux_item_id
      and next_status = 'Recebido' and details_hash is null
    returning * into prior;
  if not found then raise exception 'Confirmação sem vínculo operacional; nada foi salvo.'; end if;
  update public.equipment_events set metadata = metadata || jsonb_build_object(
    'receiptCarrier', carrier_text, 'receiptReason', reason_text,
    'receiptCondition', condition_text)
    where id = prior.event_id and source_module = 'flux';
  if not found then raise exception 'Confirmação sem evento de histórico; nada foi salvo.'; end if;
  return saved;
end;
$$;

revoke all on function public.flux_confirm_receipt_details(
  uuid,timestamptz,uuid,timestamptz,text,text,text,text) from public,anon;
grant execute on function public.flux_confirm_receipt_details(
  uuid,timestamptz,uuid,timestamptz,text,text,text,text) to authenticated;
commit;
