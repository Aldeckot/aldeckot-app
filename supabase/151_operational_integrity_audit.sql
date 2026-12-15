-- Diagnóstico somente leitura. Nenhum estado legado é corrigido por inferência.
begin;

create function public.operational_integrity_audit()
returns jsonb language plpgsql stable security definer
set search_path=public,app,pg_temp as $$
declare result jsonb;
begin
  if not app.is_admin() then
    raise exception 'Somente administradores podem consultar a auditoria operacional.';
  end if;
  with issues as (
    select 'ativo_com_chamado_aberto'::text kind,i.id::text item_id,
      c.id::text related_id,jsonb_build_object('tag',i.tag,'status',i.status,
        'caseState',c.ticket_state) details
    from public.inventory_items i join public.control_cases c
      on c.source_module='inventory' and c.source_id=i.id
      and c.followup_kind='maintenance'
      and c.ticket_state not in ('Concluído','Cancelado')
    where i.status in ('Ativo','Reserva')
    union all
    select 'manutencao_com_chamado_encerrado',i.id::text,c.id::text,
      jsonb_build_object('tag',i.tag,'status',i.status,
        'caseState',c.ticket_state)
    from public.inventory_items i join lateral (
      select id,ticket_state from public.control_cases
      where source_module='inventory' and source_id=i.id
        and followup_kind='maintenance'
      order by opened_at desc,id desc limit 1) c on true
    where i.status='Manutenção' and c.ticket_state in ('Concluído','Cancelado')
      and not exists(select 1 from public.control_cases open_case
        where open_case.source_module='inventory' and open_case.source_id=i.id
          and open_case.followup_kind='maintenance'
          and open_case.ticket_state not in ('Concluído','Cancelado'))
    union all
    select 'disponivel_sem_retorno',i.id::text,f.id::text,
      jsonb_build_object('tag',i.tag,'status',i.status,
        'sentAt',f.send_date,'destination',f.destination_company,
        'reason',f.reason)
    from public.inventory_items i join public.flux_items f
      on f.inventory_item_id=i.id or
        (f.source_module='inventory' and f.source_record_id=i.id)
    where i.status in ('Ativo','Reserva') and f.movement='Envio'
      and f.reason<>'Aquisição' and f.status in ('Em Trânsito','Entregue','Recebido')
      and not exists(select 1 from public.flux_items r where r.return_of=f.id)
    union all
    select 'chamados_abertos_duplicados',c.source_id::text,
      min(c.id::text),jsonb_build_object('sourceModule',c.source_module,
        'count',count(*),'caseIds',jsonb_agg(c.id order by c.opened_at))
    from public.control_cases c where c.followup_kind='maintenance'
      and c.ticket_state not in ('Concluído','Cancelado')
    group by c.source_module,c.source_id having count(*)>1
    union all
    select 'envio_manutencao_sem_vinculo',coalesce(f.inventory_item_id,
      f.source_record_id)::text,f.id::text,
      jsonb_build_object('tag',f.tag,'sourceModule',f.source_module,
        'sentAt',f.send_date,'destination',f.destination_company)
    from public.flux_items f where f.movement='Envio' and f.reason='Manutenção'
      and not exists(select 1 from public.operational_case_flux_links l
        where l.send_id=f.id)
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'itemId',item_id,
    'relatedId',related_id,'details',details) order by kind,item_id,related_id),
    '[]'::jsonb) into result from issues;
  return result;
end; $$;
revoke all on function public.operational_integrity_audit() from public,anon;
grant execute on function public.operational_integrity_audit() to authenticated;

commit;
