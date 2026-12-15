-- Valida a condição física antes de liberar um patrimônio ou encerrar sua OS.
-- Não regulariza registros legados automaticamente.
begin;

create table public.operational_case_flux_links (
  send_id uuid primary key references public.flux_items(id) on delete restrict,
  case_id uuid not null references public.control_cases(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (case_id, send_id)
);
create index operational_case_flux_links_case_idx
  on public.operational_case_flux_links(case_id, created_at desc);
alter table public.operational_case_flux_links enable row level security;
revoke all on public.operational_case_flux_links from public, anon, authenticated;

create function app.link_flux_maintenance_case() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
declare linked_case uuid; matches integer;
begin
  if new.movement <> 'Envio' or new.reason <> 'Manutenção' then return new; end if;
  select count(*), min(c.id::text)::uuid into matches, linked_case
    from public.control_cases c
    where c.followup_kind='maintenance'
      and c.ticket_state not in ('Concluído','Cancelado')
      and ((c.source_module='inventory' and c.source_id=new.inventory_item_id
        and new.inventory_item_id is not null)
        or (c.source_module='management' and c.source_id=new.source_record_id
          and new.source_module='management'));
  if matches > 1 then
    raise exception 'Há mais de um chamado aberto para a mesma origem. Revise antes de vincular o envio.';
  end if;
  if linked_case is not null then
    insert into public.operational_case_flux_links(send_id,case_id)
      values(new.id,linked_case) on conflict (send_id) do nothing;
    if not exists (select 1 from public.operational_case_flux_links
      where send_id=new.id and case_id=linked_case) then
      raise exception 'O envio já está vinculado a outro chamado.';
    end if;
  end if;
  return new;
end; $$;
create trigger zzz_flux_maintenance_case_link
  after insert or update of reason,source_module,source_record_id,inventory_item_id
  on public.flux_items for each row execute function app.link_flux_maintenance_case();

create function app.inventory_operational_pending(p_item_id uuid, p_exclude_case uuid default null)
returns jsonb language sql stable security definer set search_path=public,app,pg_temp as $$
  select jsonb_build_object(
    'cases', coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'controlItemId',c.control_item_id,'state',c.ticket_state,
      'openedAt',c.opened_at) order by c.opened_at desc)
      from public.control_cases c
      left join public.control_items ci on ci.id=c.control_item_id
      where c.followup_kind='maintenance'
        and c.ticket_state not in ('Concluído','Cancelado')
        and c.id is distinct from p_exclude_case
        and ((c.source_module='inventory' and c.source_id=p_item_id)
          or ci.inventory_item_id=p_item_id)), '[]'::jsonb),
    'flux', coalesce((select jsonb_agg(jsonb_build_object(
      'id',f.id,'sentAt',f.send_date,'destination',f.destination_company,
      'reason',f.reason,'observations',f.notes) order by f.send_date desc,f.id)
      from public.flux_items f
      where f.movement='Envio' and f.reason<>'Aquisição'
        and f.status in ('Em Trânsito','Entregue','Recebido')
        and (f.inventory_item_id=p_item_id or
          (f.source_module='inventory' and f.source_record_id=p_item_id))
        and not exists(select 1 from public.flux_items r where r.return_of=f.id)), '[]'::jsonb)
  );
$$;

create function public.inventory_operational_pending(p_item_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public,app,pg_temp as $$
declare item public.inventory_items%rowtype;
begin
  select * into item from public.inventory_items where id=p_item_id;
  if item.id is null or not app.has_active_account() or
    not coalesce(app.can_manage_module_table(item.table_id,'inventory','read'),false) then
    raise exception 'Equipamento não disponível para consulta.';
  end if;
  return app.inventory_operational_pending(p_item_id);
end; $$;
revoke all on function public.inventory_operational_pending(uuid) from public,anon;
grant execute on function public.inventory_operational_pending(uuid) to authenticated;

create function app.guard_inventory_operational_pending() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
declare pending jsonb; current_case uuid;
begin
  if new.status not in ('Ativo','Reserva') or
    (new.status is not distinct from old.status and
      new.location is not distinct from old.location and
      new.sector is not distinct from old.sector) then return new; end if;
  current_case := nullif(current_setting('app.operational_case_completion',true),'')::uuid;
  pending := app.inventory_operational_pending(new.id,current_case);
  if jsonb_array_length(pending->'flux')>0 then
    raise exception 'Retorno pendente no Flux. Registre o retorno físico antes de ativar, reservar ou instalar o equipamento. Envio: %',
      pending->'flux'->0->>'id';
  end if;
  if jsonb_array_length(pending->'cases')>0 then
    raise exception 'Chamado de manutenção em aberto. Conclua o chamado no Controle TI antes de ativar ou reservar o equipamento. Chamado: %',
      pending->'cases'->0->>'id';
  end if;
  return new;
end; $$;
create trigger inventory_operational_pending_guard
  before update of status,location,sector on public.inventory_items
  for each row execute function app.guard_inventory_operational_pending();

create function app.guard_management_operational_pending() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
declare active_case uuid;
begin
  if not exists(select 1 from public.module_tables
    where id=new.table_id and module='management') or
    new.payload->>'status' not in ('Ativo','Reserva') or
    (new.payload->>'status' is not distinct from old.payload->>'status' and
      new.payload->>'location' is not distinct from old.payload->>'location' and
      new.payload->>'sector' is not distinct from old.payload->>'sector') then
    return new;
  end if;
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
      and c.id::text is distinct from coalesce(
        current_setting('app.operational_case_completion',true),'')
    order by c.opened_at desc limit 1;
  if active_case is not null then
    raise exception 'Chamado de manutenção aberto no Controle TI. Conclua o chamado antes de ativar ou reservar este computador. Chamado: %',active_case;
  end if;
  return new;
end; $$;
create trigger management_operational_pending_guard
  before update of payload on public.module_records
  for each row execute function app.guard_management_operational_pending();

create function app.guard_formal_control_completion() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
declare active_case uuid;
begin
  if new.status is distinct from 'Manutenção concluída' or
    old.status='Manutenção concluída' then return new; end if;
  select id into active_case from public.control_cases
    where control_item_id=new.id and followup_kind='maintenance'
      and ticket_state not in ('Concluído','Cancelado')
    order by opened_at desc limit 1;
  if active_case is not null and
    coalesce(current_setting('app.operational_case_completion',true),'')<>active_case::text then
    raise exception 'Use Fechar chamado para registrar a resolução e a condição operacional final.';
  end if;
  return new;
end; $$;
create trigger formal_control_completion_guard
  before update of status on public.control_items
  for each row execute function app.guard_formal_control_completion();

create function app.guard_control_case_operational_close() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if new.ticket_state='Concluído' and old.ticket_state is distinct from 'Concluído'
    and old.followup_kind='maintenance' and old.source_module in ('inventory','management')
    and coalesce(current_setting('app.operational_case_completion',true),'')<>old.id::text then
    raise exception 'Conclua o chamado pelo fluxo operacional para atualizar o equipamento e validar o Flux.';
  end if;
  return new;
end; $$;
create trigger control_case_operational_close_guard
  before update of ticket_state on public.control_cases
  for each row execute function app.guard_control_case_operational_close();

-- Durante a conclusão formal, o encerramento do episódio ocorre após a atualização
-- patrimonial, na mesma transação. Nos demais caminhos o gatilho legado continua.
drop trigger control_case_from_item on public.control_items;
create trigger control_case_from_item
  after insert or update of status on public.control_items
  for each row when (new.status <> 'Manutenção concluída' or
    coalesce(current_setting('app.operational_case_completion',true),'')='')
  execute function app.sync_control_case_from_item();

commit;
