-- Exclui uma ramificação de setor sem apagar equipamentos ou fatos históricos.
-- A prévia e o commit usam o mesmo conjunto, incluindo vínculos legados ocultos.
begin;

create function app.inventory_sector_retirement_snapshot(p_branch_id uuid)
returns jsonb language plpgsql stable security definer
set search_path=public,app,pg_temp as $$
declare
  branch_row public.inventory_branches%rowtype;
  related_branches uuid[];
  inventory_rows jsonb;
  management_rows jsonb;
  matched_count integer;
begin
  if auth.uid() is null or not app.has_active_account() or
    not coalesce(app.can_manage_module('inventory','delete'),false) then
    raise exception 'Sem permissão para excluir este setor.';
  end if;
  select * into branch_row from public.inventory_branches where id=p_branch_id;
  if branch_row.id is null then raise exception 'Setor não encontrado.'; end if;
  if branch_row.classification_key is not null then
    raise exception 'Esta ramificação é uma classificação, não um setor físico.';
  end if;
  select coalesce(array_agg(b.id order by b.id),'{}'::uuid[]) into related_branches
    from public.inventory_branches b where b.classification_key is null
      and app.inventory_branch_key(b.name)=app.inventory_branch_key(branch_row.name);
  select coalesce(jsonb_agg(jsonb_build_array(i.id,i.updated_at,i.sector,i.branch_id,
    (select count(*) from public.inventory_branch_memberships m
      where m.item_id=i.id and m.branch_id=any(related_branches)),i.tag,i.serial) order by i.id),'[]'::jsonb)
    into inventory_rows from public.inventory_items i
    where app.inventory_branch_sector_match(branch_row.name,i.sector)
      or i.branch_id=any(related_branches) or exists (select 1 from public.inventory_branch_memberships m
        where m.item_id=i.id and m.branch_id=any(related_branches));
  select coalesce(jsonb_agg(jsonb_build_array(r.id,r.updated_at,r.payload->>'sector',
    coalesce(r.payload->>'tag',r.payload->>'TAG'),
    coalesce(r.payload->>'serial',r.payload->>'numeroSerie'),r.payload->>'setor')
    order by r.id),'[]'::jsonb) into management_rows
    from public.module_records r join public.module_tables t on t.id=r.table_id
    where t.module='management' and
      app.inventory_branch_sector_match(branch_row.name,
        coalesce(nullif(r.payload->>'sector',''),r.payload->>'setor'));
  -- Só deduplicar identidades fortes e únicas nos dois módulos. TAG ou série
  -- isolada pode repetir em registros legados e não prova identidade física.
  select count(*) into matched_count from jsonb_array_elements(management_rows) r
    where nullif(btrim(r->>3),'') is not null and nullif(btrim(r->>4),'') is not null
      and (select count(*) from jsonb_array_elements(inventory_rows) i
        where lower(btrim(i->>5))=lower(btrim(r->>3))
          and lower(btrim(i->>6))=lower(btrim(r->>4)))=1
      and (select count(*) from jsonb_array_elements(management_rows) m
        where lower(btrim(m->>3))=lower(btrim(r->>3))
          and lower(btrim(m->>4))=lower(btrim(r->>4)))=1;
  return jsonb_build_object('branchId',branch_row.id,'branchIds',to_jsonb(related_branches),
    'name',branch_row.name,
    'inventoryCount',jsonb_array_length(inventory_rows),
    'managementCount',jsonb_array_length(management_rows),
    'affectedEquipmentCount',jsonb_array_length(inventory_rows)+
      jsonb_array_length(management_rows)-matched_count,
    'token',md5(branch_row.id::text||branch_row.name||related_branches::text||
      inventory_rows::text||management_rows::text));
end; $$;
revoke all on function app.inventory_sector_retirement_snapshot(uuid) from public,anon,authenticated;

create function public.preview_inventory_sector_retirement(p_branch_id uuid)
returns jsonb language sql stable security definer set search_path=public,app,pg_temp as $$
  select app.inventory_sector_retirement_snapshot(p_branch_id)
$$;
revoke all on function public.preview_inventory_sector_retirement(uuid) from public,anon;
grant execute on function public.preview_inventory_sector_retirement(uuid) to authenticated;

-- Limpar apenas o setor não ativa, reserva nem desloca um equipamento.
create or replace function app.guard_inventory_operational_pending() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
declare pending jsonb; current_case uuid;
begin
  if new.status is not distinct from old.status and
    new.location is not distinct from old.location and
    new.sector='' and old.sector<>'' then return new; end if;
  if new.status not in ('Ativo','Reserva') or
    (new.status is not distinct from old.status and
      new.location is not distinct from old.location and
      new.sector is not distinct from old.sector) then return new; end if;
  current_case := nullif(current_setting('app.operational_case_completion',true),'')::uuid;
  pending := app.inventory_operational_pending(new.id,current_case);
  if jsonb_array_length(pending->'flux')>0 then
    raise exception 'Retorno pendente no Flux. Registre o retorno físico antes de ativar, reservar ou instalar o equipamento. Envio: %',pending->'flux'->0->>'id';
  end if;
  if jsonb_array_length(pending->'cases')>0 then
    raise exception 'Chamado de manutenção em aberto. Conclua o chamado no Controle TI antes de ativar ou reservar o equipamento. Chamado: %',pending->'cases'->0->>'id';
  end if;
  return new;
end; $$;

create or replace function app.guard_management_operational_pending() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
declare active_case uuid;
begin
  if not exists(select 1 from public.module_tables
    where id=new.table_id and module='management') then return new; end if;
  if new.payload->>'status' is not distinct from old.payload->>'status' and
    new.payload->>'location' is not distinct from old.payload->>'location' and
    new.payload->>'sector'='' and
    coalesce(nullif(old.payload->>'sector',''),old.payload->>'setor')<>''
    then return new; end if;
  if new.payload->>'status' not in ('Ativo','Reserva') or
    (new.payload->>'status' is not distinct from old.payload->>'status' and
      new.payload->>'location' is not distinct from old.payload->>'location' and
      new.payload->>'sector' is not distinct from old.payload->>'sector') then return new; end if;
  if exists(select 1 from public.flux_items f
    where f.source_module='management' and f.source_record_id=new.id
      and f.movement='Envio' and f.reason<>'Aquisição'
      and f.status in ('Em Trânsito','Entregue','Recebido')
      and not exists(select 1 from public.flux_items r where r.return_of=f.id)) then
    raise exception 'Retorno pendente no Flux para este computador. Registre o retorno físico primeiro.';
  end if;
  select c.id into active_case from public.control_cases c
    join public.control_items ci on ci.id=c.control_item_id
    where ci.management_record_id=new.id and c.followup_kind='maintenance'
      and c.ticket_state not in ('Concluído','Cancelado')
      and c.id::text is distinct from coalesce(current_setting('app.operational_case_completion',true),'')
    order by c.opened_at desc limit 1;
  if active_case is not null then
    raise exception 'Chamado de manutenção aberto no Controle TI. Conclua o chamado antes de ativar ou reservar este computador. Chamado: %',active_case;
  end if;
  return new;
end; $$;

create function public.retire_inventory_sector(
  p_branch_id uuid,p_preview_token text,p_operation_id uuid)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare
  branch_row public.inventory_branches%rowtype;
  item public.inventory_items%rowtype;
  saved public.inventory_items%rowtype;
  computer public.module_records%rowtype;
  review jsonb;
  previous jsonb;
  event_id uuid;
  completed public.inventory_branch_events%rowtype;
  related_branches uuid[];
  removed_memberships jsonb;
begin
  if p_branch_id is null or p_operation_id is null or nullif(p_preview_token,'') is null then
    raise exception 'Confirme a prévia atual do setor antes de excluir.';
  end if;
  if auth.uid() is null or not app.has_active_account() or
    not coalesce(app.can_manage_module('inventory','delete'),false) then
    raise exception 'Sem permissão para excluir este setor.';
  end if;
  perform pg_advisory_xact_lock(91520,hashtext(p_operation_id::text));
  select * into completed from public.inventory_branch_events
    where correlation_id=p_operation_id and operation='retire-sector' and item_id is null
    limit 1;
  if completed.id is not null then
    if completed.branch_id is distinct from p_branch_id or
      completed.details->>'token' is distinct from p_preview_token or
      completed.actor_id is distinct from auth.uid() then
      raise exception 'Identificador de operação reutilizado com outros dados.';
    end if;
    return completed.details;
  end if;
  lock table public.inventory_branches,public.inventory_items,
    public.inventory_branch_memberships,public.module_records in share row exclusive mode;
  select * into branch_row from public.inventory_branches where id=p_branch_id for update;
  if branch_row.id is null or branch_row.classification_key is not null then
    raise exception 'Setor físico não encontrado.';
  end if;
  review := app.inventory_sector_retirement_snapshot(p_branch_id);
  if review->>'token' is distinct from p_preview_token then
    raise exception 'Os vínculos deste setor mudaram. Reabra a prévia e confirme novamente.';
  end if;
  if (review->>'managementCount')::integer>0 and
    not coalesce(app.can_manage_module('management','update'),false) then
    raise exception 'Sem permissão para desvincular os computadores da Gestão TI.';
  end if;
  select array_agg(value::uuid) into related_branches
    from jsonb_array_elements_text(review->'branchIds') as ids(value);
  -- Atualize a Gestão TI primeiro: o gatilho Inventário -> Gestão TI pode
  -- limpar o setor sincronizado enquanto os itens patrimoniais são alterados.
  for computer in select r.* from public.module_records r
    join public.module_tables t on t.id=r.table_id and t.module='management'
    where app.inventory_branch_sector_match(branch_row.name,
      coalesce(nullif(r.payload->>'sector',''),r.payload->>'setor'))
    order by r.id for update of r loop
    update public.module_records set payload=computer.payload||jsonb_build_object('sector','','setor','')
      where id=computer.id;
    insert into public.equipment_events(source_module,source_event_key,source_id,
      action,affected_modules,metadata,actor_id)
      values('management','sector-retirement:'||p_operation_id||':'||computer.id,
        computer.id,'Setor excluído','["management"]'::jsonb,
        jsonb_build_object('operationId',p_operation_id,'branchId',p_branch_id,
          'previousSector',coalesce(nullif(computer.payload->>'sector',''),
            computer.payload->>'setor'),'newSector',''),auth.uid());
  end loop;
  for item in select i.* from public.inventory_items i
    where app.inventory_branch_sector_match(branch_row.name,i.sector)
      or i.branch_id=any(related_branches) or exists(select 1 from public.inventory_branch_memberships m
        where m.item_id=i.id and m.branch_id=any(related_branches))
    order by i.id for update loop
    select coalesce(jsonb_agg(m.branch_id order by m.branch_id),'[]'::jsonb)
      into removed_memberships from public.inventory_branch_memberships m
      where m.item_id=item.id and m.branch_id=any(related_branches);
    previous := jsonb_build_object('sector',item.sector,'sectorCode',item.sector_code,
      'branchId',item.branch_id,'status',item.status,'situation',item.situation,
      'location',item.location,'removedMembershipBranchIds',removed_memberships);
    update public.inventory_items set
      sector=case when app.inventory_branch_sector_match(branch_row.name,item.sector)
        then '' else item.sector end,
      branch_id=case when item.branch_id=any(related_branches) then null else item.branch_id end
      where id=item.id returning * into saved;
    event_id := gen_random_uuid();
    insert into public.equipment_events(id,source_module,source_event_key,source_id,
      inventory_item_id,action,previous_status,new_status,previous_location,
      new_location,affected_modules,metadata,actor_id)
    values(event_id,'inventory','sector-retirement:'||p_operation_id||':'||item.id,
      item.id,item.id,'Setor excluído',item.status,saved.status,item.location,
      saved.location,'["inventory"]'::jsonb,
      jsonb_build_object('operationId',p_operation_id,'branchId',p_branch_id,
        'previous',previous,'next',jsonb_build_object('sector',saved.sector,
        'sectorCode',saved.sector_code,'branchId',saved.branch_id,
        'status',saved.status,'situation',saved.situation,'location',saved.location)),auth.uid());
    insert into public.inventory_item_logs(inventory_item_id,action,message,event_id)
      values(item.id,'update',left('Setor '||branch_row.name||' excluído; vínculo atual removido. Operação '||p_operation_id,500),event_id);
    insert into public.inventory_branch_events(table_id,branch_id,item_id,operation,
      details,actor_id,correlation_id)
      values(item.table_id,p_branch_id,item.id,'unlink',
        jsonb_build_object('previous',previous,'nextSector',saved.sector,
          'nextBranchId',saved.branch_id),auth.uid(),p_operation_id);
  end loop;
  delete from public.inventory_branch_memberships where branch_id=any(related_branches);
  delete from public.inventory_branches where id=any(related_branches);
  update public.organizational_sectors set active=false
    where active and app.inventory_branch_key(name)=app.inventory_branch_key(branch_row.name);
  insert into public.inventory_branch_events(table_id,branch_id,operation,details,
    actor_id,correlation_id)
    values(branch_row.table_id,p_branch_id,'retire-sector',review,auth.uid(),p_operation_id);
  return review;
end; $$;
revoke all on function public.retire_inventory_sector(uuid,text,uuid) from public,anon;
grant execute on function public.retire_inventory_sector(uuid,text,uuid) to authenticated;

-- Impede que clientes antigos contornem a prévia e o desvínculo transacional.
create or replace function public.inventory_branch_delete(p_branch_id uuid)
returns void language plpgsql security definer set search_path=public,app,pg_temp as $$
declare branch_row public.inventory_branches%rowtype;
begin
  if not coalesce(app.can_manage_module('inventory','delete'),false) then
    raise exception 'Sem permissão para excluir ramificações.';
  end if;
  select * into branch_row from public.inventory_branches where id=p_branch_id for update;
  if branch_row.id is null then raise exception 'Ramificação não encontrada.'; end if;
  if branch_row.classification_key is null then
    raise exception 'Atualize o sistema e use a exclusão segura com prévia do setor.';
  end if;
  if exists(select 1 from public.inventory_items where branch_id=p_branch_id)
    or exists(select 1 from public.inventory_branch_memberships where branch_id=p_branch_id)
    or exists(select 1 from public.inventory_items i where i.table_id=branch_row.table_id
      and i.branch_id is null and
      app.inventory_matches_virtual_branch(branch_row.classification_key,i.equipment)) then
    raise exception 'Realocar os equipamentos antes de excluir a classificação.';
  end if;
  delete from public.inventory_branches where id=p_branch_id;
  insert into public.inventory_branch_events(table_id,branch_id,operation,details)
    values(branch_row.table_id,p_branch_id,'delete',jsonb_build_object('name',branch_row.name));
end; $$;

notify pgrst,'reload schema';
commit;
