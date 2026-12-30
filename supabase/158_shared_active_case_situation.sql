-- Situação técnica atual é derivada da OS aberta, sem sobrescrever o status local.
begin;

create function public.active_equipment_case_situations()
returns jsonb language plpgsql stable security definer
set search_path=public,app,pg_temp as $$
declare result jsonb;
begin
  if auth.uid() is null or not app.has_active_account() then
    raise exception 'Conta ativa necessária para consultar os chamados.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'caseId',c.id,'state',c.ticket_state,'openedAt',c.opened_at,
    'inventoryItemId',coalesce(ci.inventory_item_id,
      case when c.source_module='inventory' then c.source_id end),
    'managementRecordId',ci.management_record_id,
    'managementComputerId',coalesce(m.management_computer_id,
      case when c.source_module='management' then c.source_id end),
    'fluxSendIds',coalesce((select jsonb_agg(l.send_id) from public.operational_case_flux_links l
      where l.case_id=c.id),'[]'::jsonb)
  ) order by c.opened_at desc,c.id desc),'[]'::jsonb) into result
  from public.control_cases c
  left join public.control_items ci on ci.id=c.control_item_id
  left join public.module_records m on m.id=ci.management_record_id
  where c.ticket_state is not null and c.ticket_state not in ('Concluído','Cancelado')
    and c.table_id is not null
    and coalesce(app.can_manage_module_table(c.table_id,'control','read'),false);
  return result;
end; $$;

revoke all on function public.active_equipment_case_situations() from public,anon;
grant execute on function public.active_equipment_case_situations() to authenticated;
notify pgrst,'reload schema';
commit;
