-- Provisiona os setores de navegação sem reclassificar equipamentos existentes.
begin;

create or replace function app.inventory_default_sectors()
returns table(name text, sort_order integer)
language sql stable set search_path = public as $$
  values
    ('Frente de Loja'::text, 100), ('Doca', 101), ('Escritório', 102),
    ('Informática', 103), ('Monitoramento', 104), ('Tesouraria', 105),
    ('Padaria', 106), ('Açougue', 107), ('Refeitório', 108)
$$;

create or replace function app.provision_inventory_sectors(p_table_id uuid)
returns void language plpgsql security definer set search_path = public, app as $$
begin
  insert into public.inventory_branches(table_id, name, position)
  select t.id, s.name, s.sort_order
  from public.module_tables t
  cross join app.inventory_default_sectors() s
  where t.id = p_table_id and t.module = 'inventory'
  on conflict (table_id, name_key) do nothing;
end $$;

create or replace function app.provision_inventory_sectors_on_table()
returns trigger language plpgsql security definer set search_path = public, app as $$
begin
  if new.module = 'inventory' then
    perform app.provision_inventory_sectors(new.id);
  end if;
  return new;
end $$;

drop trigger if exists provision_inventory_sectors_after_insert on public.module_tables;
create trigger provision_inventory_sectors_after_insert
after insert on public.module_tables for each row
execute function app.provision_inventory_sectors_on_table();

select app.provision_inventory_sectors(t.id)
from public.module_tables t where t.module = 'inventory';

revoke all on function app.inventory_default_sectors(), app.provision_inventory_sectors(uuid),
  app.provision_inventory_sectors_on_table() from public, anon, authenticated;

commit;
