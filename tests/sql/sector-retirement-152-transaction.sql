-- Cenário fictício executado somente no PostgreSQL isolado; tudo é revertido.
begin;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $test$
declare
  category_id uuid;
  management_table_id uuid;
  v_branch_id uuid;
  empty_branch_id uuid;
  physical_id uuid;
  shared_id uuid;
  management_id uuid;
  legacy_management_id uuid;
  duplicate_management_id uuid;
  physical_tag text := gen_random_uuid()::text;
  physical_serial text := gen_random_uuid()::text;
  preview jsonb;
  operation_id uuid := gen_random_uuid();
  stale_rejected boolean := false;
begin
  select id into category_id from public.module_tables
    where module='inventory' and name='MONITORES' limit 1;
  if category_id is null then raise exception 'Categoria fictícia ausente.'; end if;
  empty_branch_id := public.inventory_branch_create(category_id,'Checkout');
  preview := public.preview_inventory_sector_retirement(empty_branch_id);
  if (preview->>'affectedEquipmentCount')::integer<>0 then
    raise exception 'Setor Checkout vazio apresenta vínculos inexistentes.';
  end if;
  perform public.retire_inventory_sector(empty_branch_id,preview->>'token',gen_random_uuid());
  if exists(select 1 from public.inventory_branches where id=empty_branch_id) then
    raise exception 'Setor Checkout vazio não foi excluído.';
  end if;
  v_branch_id := public.inventory_branch_create(category_id,'Setor Fictício 152');
  insert into public.inventory_items(table_id,equipment,model,tag,serial,sector,location,
    status,situation,branch_id)
    values(category_id,'Monitor teste setor','Modelo fictício',physical_tag,physical_serial,
      'Setor Fictício 152','Sala 02','Ativo','Normal',v_branch_id)
    returning id into physical_id;
  insert into public.inventory_items(table_id,equipment,model,tag,sector,location,
    status,situation)
    values(category_id,'Monitor teste compartilhamento','Modelo fictício',
      gen_random_uuid()::text,'Doca','Sala 03','Reserva','Normal')
    returning id into shared_id;
  insert into public.inventory_branch_memberships(item_id,table_id,branch_id)
    values(shared_id,category_id,v_branch_id);
  insert into public.module_tables(module,name)
    values('management','Gestão fictícia 152') returning id into management_table_id;
  insert into public.module_records(table_id,payload)
    values(management_table_id,jsonb_build_object('equipment','Computador fictício',
      'model','Modelo fictício','tag',gen_random_uuid()::text,
      'serial',gen_random_uuid()::text,'sector','Setor Fictício 152',
      'location','Sala CPD','status','Inativo')) returning id into management_id;
  insert into public.module_records(table_id,payload)
    values(management_table_id,jsonb_build_object('equipment','Monitor fictício espelhado',
      'model','Modelo fictício','tag',physical_tag,'serial',physical_serial,
      'sector','Setor Fictício 152','location','Sala 02','status','Ativo'))
      returning id into duplicate_management_id;
  insert into public.module_records(table_id,payload)
    values(management_table_id,jsonb_build_object('equipment','Computador legado fictício',
      'tag',gen_random_uuid()::text,'setor','Setor Fictício 152',
      'location','Sala CPD','status','Inativo')) returning id into legacy_management_id;
  preview := public.preview_inventory_sector_retirement(v_branch_id);
  if (preview->>'inventoryCount')::integer<>2 or
    (preview->>'affectedEquipmentCount')::integer<>4 then
    raise exception 'Prévia ignorou equipamento físico ou vínculo legado.';
  end if;
  insert into public.inventory_items(table_id,equipment,model,tag,sector,location)
    values(category_id,'Monitor teste concorrência','Modelo fictício',
      gen_random_uuid()::text,'Setor Fictício 152','Sala 04');
  begin
    perform public.retire_inventory_sector(v_branch_id,preview->>'token',operation_id);
  exception when others then
    stale_rejected := position('mudaram' in sqlerrm)>0;
  end;
  if not stale_rejected or not exists(select 1 from public.inventory_branches where id=v_branch_id) then
    raise exception 'Uma prévia desatualizada não foi rejeitada integralmente.';
  end if;
  preview := public.preview_inventory_sector_retirement(v_branch_id);
  if (preview->>'inventoryCount')::integer<>3 or
    (preview->>'affectedEquipmentCount')::integer<>5 then
    raise exception 'A prévia atualizada não refletiu o vínculo concorrente.';
  end if;
  perform public.retire_inventory_sector(v_branch_id,preview->>'token',operation_id);
  if exists(select 1 from public.inventory_branches where id=v_branch_id)
    or exists(select 1 from public.inventory_branch_memberships where branch_id=v_branch_id)
    or not exists(select 1 from public.inventory_items where id=physical_id
      and sector='' and sector_code is null and branch_id is null
      and location='Sala 02' and status='Ativo')
    or not exists(select 1 from public.inventory_items where id=shared_id
      and sector='Doca' and location='Sala 03' and status='Reserva')
    or not exists(select 1 from public.module_records where id=management_id
      and payload->>'sector'='' and payload->>'location'='Sala CPD'
      and payload->>'status'='Inativo')
    or not exists(select 1 from public.module_records where id=duplicate_management_id
      and payload->>'sector'='' and payload->>'location'='Sala 02'
      and payload->>'status'='Ativo')
    or not exists(select 1 from public.module_records where id=legacy_management_id
      and payload->>'sector'='' and payload->>'setor'=''
      and payload->>'location'='Sala CPD'
      and payload->>'status'='Inativo') then
    raise exception 'Exclusão alterou outro campo, perdeu equipamento ou deixou vínculo.';
  end if;
  if (select count(*) from public.equipment_events
      where metadata->>'operationId'=operation_id::text and
        source_module='inventory')<>3 then
    raise exception 'A exclusão não auditou todos os equipamentos afetados.';
  end if;
  if not exists(select 1 from public.equipment_events
      where metadata->>'operationId'=operation_id::text and
        source_module='management' and source_id=management_id) then
    raise exception 'A Gestão TI não foi auditada com o mesmo identificador.';
  end if;
end
$test$;
rollback;
