-- Exercita o recebimento independente com registros fictícios e rollback integral.
begin;

do $setup$
declare
  admin_id uuid;
  inventory_table_id uuid;
  flux_table_id uuid;
begin
  select id into strict admin_id from public.profiles
    where role = 'admin' and status = 'active' order by id limit 1;
  insert into public.module_tables(module, name)
    values ('inventory', 'Ensaio recebimento ' || left(gen_random_uuid()::text, 8))
    returning id into inventory_table_id;
  insert into public.module_tables(module, name)
    values ('flux', 'Ensaio recebimento ' || left(gen_random_uuid()::text, 8))
    returning id into flux_table_id;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  perform set_config('aldeckot.test_receipt_inventory_table', inventory_table_id::text, true);
  perform set_config('aldeckot.test_receipt_flux_table', flux_table_id::text, true);
end;
$setup$;

set local role authenticated;
do $test$
declare
  inventory_table_id uuid := current_setting('aldeckot.test_receipt_inventory_table')::uuid;
  flux_table_id uuid := current_setting('aldeckot.test_receipt_flux_table')::uuid;
  first_request uuid := gen_random_uuid();
  second_request uuid := gen_random_uuid();
  first_flux public.flux_items%rowtype;
  second_flux public.flux_items%rowtype;
  inventory_id uuid;
  values_new jsonb := jsonb_build_object(
    'equipment', 'Nobreak fictício', 'model', 'Modelo ensaio', 'brand', 'APC',
    'tag', '#', 'serial', '*', 'status', 'Reserva', 'situation', 'Normal',
    'sector', 'Escritório', 'location', 'Sala de testes', 'origin', 'Fornecedor',
    'destination', 'Escritório', 'receivedBy', 'Responsável de ensaio',
    'receivedDate', current_date::text, 'reason', 'Aquisição', 'notes', 'Teste');
  values_existing jsonb;
  rejected boolean := false;
begin
  select * into first_flux from public.flux_register_independent_receipt(
    first_request, flux_table_id, inventory_table_id, null, values_new);
  assert first_flux.id is not null and first_flux.movement = 'Recebimento'
    and first_flux.status = 'Recebido' and first_flux.tag = '#'
    and first_flux.serial = '*', 'Novo recebimento não criou a entrada correta';
  inventory_id := first_flux.inventory_item_id;
  assert inventory_id is not null and exists (
    select 1 from public.inventory_items where id = inventory_id and status = 'Reserva'
      and location = 'Sala de testes'), 'Inventário não foi atualizado';
  assert (select id from public.flux_register_independent_receipt(
    first_request, flux_table_id, inventory_table_id, null, values_new)) = first_flux.id,
    'Repetição da confirmação não foi idempotente';
  values_existing := values_new - 'equipment' - 'model' - 'brand' - 'tag' - 'serial'
    || jsonb_build_object('status', 'Ativo', 'location', 'Bancada de testes');
  select * into second_flux from public.flux_register_independent_receipt(
    second_request, flux_table_id, null, inventory_id, values_existing);
  assert second_flux.inventory_item_id = inventory_id
    and (select status from public.inventory_items where id = inventory_id) = 'Ativo'
    and (select location from public.inventory_items where id = inventory_id)
      = 'Bancada de testes', 'Recebimento existente não atualizou o mesmo equipamento';
  assert (select count(*) from public.equipment_events
    where source_event_key in ('independent-receipt:' || first_request::text,
      'independent-receipt:' || second_request::text)) = 2,
    'Os eventos compartilhados não foram registrados';
  begin
    perform public.flux_register_independent_receipt(
      second_request, flux_table_id, null, inventory_id,
      values_existing || '{"location":"Outro local"}'::jsonb);
  exception when raise_exception then rejected := true;
  end;
  assert rejected, 'O mesmo token aceitou outros dados';
end;
$test$;
reset role;
select 'flux_independent_receipt_134_ok';
rollback;
