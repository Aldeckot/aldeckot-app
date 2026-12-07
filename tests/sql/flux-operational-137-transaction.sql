-- Confirmação logística em duas etapas, autoria, idempotência e rollback.
begin;
do $setup$
declare admin_id uuid; flux_table_id uuid;
begin
  select id into strict admin_id from public.profiles
    where role = 'admin' and status = 'active' order by id limit 1;
  insert into public.module_tables(module, name)
    values ('flux', 'Ensaio logístico ' || left(gen_random_uuid()::text, 8))
    returning id into flux_table_id;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  perform set_config('aldeckot.test_logistics_flux_table', flux_table_id::text, true);
end;
$setup$;

set local role authenticated;
do $test$
declare
  flux_table_id uuid := current_setting('aldeckot.test_logistics_flux_table')::uuid;
  movement public.flux_items%rowtype;
  request_transit uuid := gen_random_uuid();
  request_delivery uuid := gen_random_uuid();
  delivery_at timestamptz := now();
  rejected boolean := false;
begin
  insert into public.flux_items(table_id, movement, equipment, model, brand,
    serial, tag, sender_company, destination_company, sender_responsible,
    receiver_responsible, send_date, received_date, shipping_type, reason, status)
  values (flux_table_id, 'Envio', 'Nobreak fictício', 'Modelo teste', 'APC',
    'SER-LOG-137', 'TAG-LOG-137', 'Origem', 'Destino', 'Remetente',
    null, current_date, null, 'Transporte Interno', 'Transferência', 'Pendente')
  returning * into movement;

  select * into movement from public.flux_confirm_operation(
    movement.id, movement.updated_at, request_transit, 'Em Trânsito', null, null);
  assert movement.status = 'Em Trânsito' and movement.received_date is null
    and movement.receiver_responsible is null,
    'Trânsito não pode preencher recebimento';
  assert (select status from public.flux_confirm_operation(
    movement.id, movement.updated_at, request_transit, 'Em Trânsito', null, null))
    = 'Em Trânsito', 'Reenvio idempotente de trânsito falhou';

  begin
    perform public.flux_confirm_operation(movement.id, movement.updated_at,
      gen_random_uuid(), 'Entregue', delivery_at, null);
  exception when others then rejected := true;
  end;
  assert rejected, 'Entrega sem responsável foi aceita';

  select * into movement from public.flux_confirm_operation(
    movement.id, movement.updated_at, request_delivery, 'Entregue',
    delivery_at, 'Recebedor de ensaio');
  assert movement.status = 'Entregue'
    and movement.received_date = current_date
    and movement.receiver_responsible = 'Recebedor de ensaio',
    'Entrega não registrou os dados confirmados';
  assert (select status from public.flux_confirm_operation(
    movement.id, movement.updated_at, request_delivery, 'Entregue',
    delivery_at, 'Recebedor de ensaio')) = 'Entregue',
    'Reenvio idempotente de entrega falhou';
  perform set_config('aldeckot.test_logistics_item', movement.id::text, true);
  perform set_config('aldeckot.test_logistics_transit', request_transit::text, true);
  perform set_config('aldeckot.test_logistics_delivery', request_delivery::text, true);
end;
$test$;
reset role;
do $audit$
begin
  assert (select count(*) from public.flux_operational_confirmations
    where flux_item_id = current_setting('aldeckot.test_logistics_item')::uuid) = 2,
    'Confirmações duplicadas ou ausentes';
  assert (select count(*) from public.equipment_events
    where source_event_key in (
      'operation:' || current_setting('aldeckot.test_logistics_transit'),
      'operation:' || current_setting('aldeckot.test_logistics_delivery'))) = 2,
    'Auditoria logística incompleta';
end;
$audit$;
rollback;
