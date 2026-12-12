-- Recebimento final: detalhes atômicos, auditoria e reenvio seguro.
begin;

do $setup$
declare actor uuid; table_id uuid; item_id uuid;
begin
  select id into strict actor from public.profiles
    where role = 'admin' and status = 'active' order by id limit 1;
  insert into public.module_tables(module, name)
    values ('flux', 'Ensaio confirmação ' || left(gen_random_uuid()::text, 8))
    returning id into table_id;
  insert into public.flux_items(table_id, movement, equipment, model, brand,
    serial, tag, sender_company, destination_company, sender_responsible,
    receiver_responsible, send_date, received_date, shipping_type, reason, status)
    values (table_id, 'Recebimento', 'Monitor fictício', 'Modelo teste', 'Marca teste',
      'SER-RCPT-147', 'TAG-RCPT-147', 'Filial', 'Matriz', 'Remetente',
      null, current_date, null, 'Transporte Interno', 'Transferência', 'Pendente')
    returning id into item_id;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('aldeckot.test_receipt_item', item_id::text, true);
end;
$setup$;

set local role authenticated;
do $test$
declare
  item_id uuid := current_setting('aldeckot.test_receipt_item')::uuid;
  version timestamptz;
  request_id uuid := gen_random_uuid();
  received_at timestamptz := now();
  movement public.flux_items%rowtype;
  rejected boolean;
begin
  select updated_at into version from public.flux_items where id = item_id;
  rejected := false;
  begin
    perform public.flux_confirm_receipt_details(item_id, version, request_id,
      received_at, 'Ricardo', 'Transporte interno', 'Retorno ao escritório', '');
  exception when others then rejected := true;
  end;
  assert rejected, 'Condição vazia foi aceita';
  assert (select status from public.flux_items where id = item_id) = 'Pendente',
    'Validação deixou o recebimento parcialmente confirmado';

  select * into movement from public.flux_confirm_receipt_details(item_id, version,
    request_id, received_at, 'Ricardo', 'Transporte interno',
    'Retorno ao escritório', 'Sem avarias');
  assert movement.status = 'Recebido' and movement.receiver_responsible = 'Ricardo'
    and movement.receipt_carrier = 'Transporte interno'
    and movement.receipt_reason = 'Retorno ao escritório'
    and movement.receipt_condition = 'Sem avarias',
    'Confirmação não salvou os dados operacionais completos';
  assert (select id from public.flux_confirm_receipt_details(item_id, version,
    request_id, received_at, 'Ricardo', 'Transporte interno',
    'Retorno ao escritório', 'Sem avarias')) = item_id, 'Reenvio idempotente falhou';

  rejected := false;
  begin
    perform public.flux_confirm_receipt_details(item_id, version, request_id,
      received_at, 'Ricardo', 'Transporte interno', 'Outro motivo', 'Sem avarias');
  exception when others then rejected := true;
  end;
  assert rejected, 'Mesmo token aceitou outros dados';
  perform set_config('aldeckot.test_receipt_request', request_id::text, true);
end;
$test$;
reset role;
do $audit$
declare
  item_id uuid := current_setting('aldeckot.test_receipt_item')::uuid;
  request_id uuid := current_setting('aldeckot.test_receipt_request')::uuid;
begin
  assert (select count(*) from public.flux_operational_confirmations
    where flux_item_id = item_id and next_status = 'Recebido' and details_hash is not null) = 1,
    'Confirmação ausente ou duplicada';
  assert (select count(*) from public.equipment_events
    where source_event_key = 'operation:' || request_id::text) = 1,
    'Reenvio duplicou o evento';
  assert (select metadata->>'receiptCondition' from public.equipment_events
    where source_event_key = 'operation:' || request_id::text) = 'Sem avarias',
    'Auditoria não recebeu a condição';
end;
$audit$;
rollback;
