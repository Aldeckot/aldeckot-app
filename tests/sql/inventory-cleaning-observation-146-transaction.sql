-- Observações de limpeza: mesma operação, idempotência e rollback.
begin;

do $setup$
declare actor uuid; table_id uuid; item_id uuid;
begin
  select id into strict actor from public.profiles
    where role = 'admin' and status = 'active' order by id limit 1;
  insert into public.module_tables(module, name)
    values ('inventory', 'Ensaio limpeza ' || left(gen_random_uuid()::text, 8))
    returning id into table_id;
  insert into public.inventory_items(table_id, equipment, model, tag, serial,
    sector, location, status, cleaning_type)
    values (table_id, 'Impressora de ensaio', 'Modelo teste',
      'CLEAN146', 'SER-CLEAN146', 'Escritório', 'Bancada', 'Ativo', 'Preventiva')
    returning id into item_id;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('aldeckot.test_cleaning_item', item_id::text, true);
end;
$setup$;

set local role authenticated;
do $test$
declare
  item_id uuid := current_setting('aldeckot.test_cleaning_item')::uuid;
  version timestamptz;
  request_id uuid := gen_random_uuid();
  event_id uuid;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  rejected boolean;
begin
  select updated_at into version from public.inventory_items where id = item_id;
  rejected := false;
  begin
    perform public.record_inventory_cleaning_with_observation(
      item_id, version - interval '1 day', 'Regular', today,
      gen_random_uuid(), 'Não deve ser salvo');
  exception when others then rejected := true;
  end;
  assert rejected, 'Versão antiga foi aceita';
  assert not exists (select 1 from public.equipment_events where source_id = item_id
    and action ilike '%limpeza%'), 'Falha parcial deixou um evento';

  event_id := public.record_inventory_cleaning_with_observation(
    item_id, version, 'Regular', today, request_id, 'Borracha e superfície higienizadas');
  assert event_id = request_id, 'Evento não usa a identidade da operação';
  assert (select metadata->>'observations' from public.equipment_events where id = event_id)
    = 'Borracha e superfície higienizadas', 'Observação não foi salva no evento';
  assert (select public.record_inventory_cleaning_with_observation(
    item_id, version, 'Regular', today, request_id,
    'Borracha e superfície higienizadas')) = event_id, 'Reenvio idempotente falhou';

  rejected := false;
  begin
    perform public.record_inventory_cleaning_with_observation(
      item_id, version, 'Regular', today, request_id, 'Outra observação');
  exception when others then rejected := true;
  end;
  assert rejected, 'Mesmo token aceitou outra observação';
  assert (select count(*) from public.equipment_events where id = event_id) = 1,
    'Reenvio duplicou o evento';
end;
$test$;
rollback;
