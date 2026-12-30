-- Categoria é apenas um agrupador. Nunca apagar equipamentos por cascata.
begin;

create or replace function app.guard_inventory_category_delete()
returns trigger language plpgsql security definer
set search_path = public, app, pg_temp as $$
begin
  if old.module = 'inventory' and exists (
    select 1 from public.inventory_items where table_id = old.id
  ) then
    raise exception 'A categoria contém equipamentos. Mova os equipamentos para outra categoria antes de excluí-la.';
  end if;
  return old;
end;
$$;

drop trigger if exists guard_inventory_category_delete on public.module_tables;
create trigger guard_inventory_category_delete
  before delete on public.module_tables for each row
  execute function app.guard_inventory_category_delete();

revoke all on function app.guard_inventory_category_delete() from public, anon, authenticated;
commit;
