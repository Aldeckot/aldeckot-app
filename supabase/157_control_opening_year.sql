-- O ano de uma OS é o ano local de sua abertura, mesmo após sua conclusão.
begin;

create function public.control_year_snapshot(p_year integer)
returns jsonb language plpgsql stable security definer
set search_path=public,app,pg_temp as $$
declare result jsonb;
begin
  if auth.uid() is null or not app.has_active_account() or p_year not between 2000 and 2100 then
    raise exception 'Ano inválido ou sessão inativa.';
  end if;
  with visible as materialized (
    select c.* from public.control_cases c
    where c.table_id is not null
      and coalesce(app.can_manage_module_table(c.table_id,'control','read'),false)
  ), chosen as materialized (
    select * from visible c where
      (c.opened_at at time zone 'America/Sao_Paulo')::date >= make_date(p_year,1,1)
      and (c.opened_at at time zone 'America/Sao_Paulo')::date < make_date(p_year+1,1,1)
  )
  select jsonb_build_object(
    'year',p_year,
    'years',coalesce((select jsonb_agg(y order by y desc) from
      (select distinct extract(year from opened_at at time zone 'America/Sao_Paulo')::integer y from visible) years),'[]'::jsonb),
    'caseIds',coalesce((select jsonb_agg(id) from chosen),'[]'::jsonb),
    'controlItemIds',coalesce((select jsonb_agg(distinct control_item_id) from chosen where control_item_id is not null),'[]'::jsonb),
    'periodStart',make_date(p_year,1,1),
    'metrics',jsonb_build_object(
      'open',(select count(*) from chosen where ticket_state not in ('Concluído','Cancelado')),
      'verification',(select count(*) from chosen where ticket_state='Em verificação'),
      'maintenance',(select count(*) from chosen where ticket_state='Em manutenção'),
      'waiting',(select count(*) from chosen where ticket_state in ('Aguardando peça','Aguardando fornecedor','Aguardando retorno')),
      'testing',(select count(*) from chosen where ticket_state='Aguardando teste'),
      'critical',(select count(*) from chosen where priority_level in ('Alta','Crítica') and ticket_state not in ('Concluído','Cancelado')),
      'completedPeriod',(select count(*) from chosen where ticket_state='Concluído'),
      'avgResolutionHours',(select round(avg(extract(epoch from (resolved_at-opened_at))/3600)::numeric,1)
        from chosen where resolved_at >= opened_at),
      'overdue',(select count(*) from public.control_case_tasks t join chosen c on c.id=t.case_id
        where t.task_state in ('Pendente','Em andamento') and t.due_at<now())),
    'queue',coalesce((select jsonb_agg(to_jsonb(q) order by q.priority_rank,q.opened_at,q.id)
      from (select c.id,c.control_item_id as "controlItemId",c.table_id as "tableId",
        c.ticket_state as state,c.priority_level as priority,c.equipment,c.tag,c.sector,c.opened_at,
        case c.priority_level when 'Crítica' then 0 when 'Alta' then 1 when 'Média' then 2 else 3 end priority_rank,
        floor(extract(epoch from (now()-c.opened_at))/3600)::integer as "ageHours"
        from chosen c where c.ticket_state not in ('Concluído','Cancelado')
        order by priority_rank,c.opened_at,c.id limit 8) q),'[]'::jsonb),
    'activity',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc,a.id desc)
      from (select t.id,t.case_id as "caseId",t.next_state as state,t.reason,t.created_at,
        c.control_item_id as "controlItemId",c.table_id as "tableId",c.equipment,c.tag
        from public.control_case_transitions t join chosen c on c.id=t.case_id
        where t.source<>'backfill' order by t.created_at desc,t.id desc limit 6) a),'[]'::jsonb),
    'interventions',coalesce((select jsonb_agg(to_jsonb(v) order by v.occurred_at desc,v.id desc)
      from (select i.id,i.case_id as "caseId",i.intervention_type as type,
        i.description,i.occurred_at,c.equipment,c.tag,c.control_item_id as "controlItemId",c.table_id as "tableId"
        from public.control_case_interventions i join chosen c on c.id=i.case_id
        order by i.occurred_at desc,i.id desc limit 6) v),'[]'::jsonb),
    'overdueTasks',coalesce((select jsonb_agg(to_jsonb(t) order by t.due_at,t.id)
      from (select k.id,k.case_id as "caseId",k.description,k.task_state as state,k.priority,k.due_at,
        c.equipment,c.tag,c.control_item_id as "controlItemId",c.table_id as "tableId"
        from public.control_case_tasks k join chosen c on c.id=k.case_id
        where k.task_state in ('Pendente','Em andamento') and k.due_at<now()
        order by k.due_at,k.id limit 8) t),'[]'::jsonb),
    'interventionsAvailable',true,'tasksAvailable',true)
  into result;
  return result;
end; $$;

create function public.list_control_cases_for_year(
  p_year integer,p_tab text default 'all',p_query text default '',p_state text default '',
  p_priority text default '',p_page integer default 1,p_page_size integer default 25
) returns jsonb language plpgsql stable security definer
set search_path=public,app,pg_temp as $$
declare result jsonb;
begin
  if auth.uid() is null or not app.has_active_account() or p_year not between 2000 and 2100
    or p_tab not in ('all','active','history') or p_page is null or p_page<1
    or p_page_size not in (10,25,50,100) or char_length(coalesce(p_query,''))>100 then
    raise exception 'Filtros ou paginação inválidos para os chamados.';
  end if;
  with filtered as materialized (
    select c.id,c.control_item_id,c.table_id,t.name as table_name,
      c.source_module,c.source_id,c.followup_kind,c.ticket_state,c.priority_level as priority,
      c.equipment,c.tag,c.serial,c.sector,c.opened_at,c.updated_at,c.resolved_at,c.closed_at,c.requires_review
    from public.control_cases c left join public.module_tables t on t.id=c.table_id
    where c.table_id is not null and coalesce(app.can_manage_module_table(c.table_id,'control','read'),false)
      and (c.opened_at at time zone 'America/Sao_Paulo')::date >= make_date(p_year,1,1)
      and (c.opened_at at time zone 'America/Sao_Paulo')::date < make_date(p_year+1,1,1)
      and (p_tab='all'
        or (p_tab='active' and c.ticket_state not in ('Concluído','Cancelado'))
        or (p_tab='history' and c.ticket_state in ('Concluído','Cancelado')))
      and (coalesce(p_state,'')='' or c.ticket_state=p_state)
      and (coalesce(p_priority,'')='' or c.priority_level=p_priority)
      and (btrim(coalesce(p_query,''))='' or c.equipment ilike '%'||btrim(p_query)||'%'
        or c.tag ilike '%'||btrim(p_query)||'%' or c.serial ilike '%'||btrim(p_query)||'%'
        or c.sector ilike '%'||btrim(p_query)||'%' or t.name ilike '%'||btrim(p_query)||'%')
  ), page_rows as (
    select * from filtered
    order by case when p_tab='active' then
      case priority when 'Crítica' then 0 when 'Alta' then 1 when 'Média' then 2 else 3 end end,
      case when p_tab='active' then opened_at end,
      case when p_tab<>'active' then coalesce(closed_at,updated_at) end desc,id desc
    limit p_page_size offset (p_page-1)*p_page_size
  )
  select jsonb_build_object('total',(select count(*) from filtered),'page',p_page,'pageSize',p_page_size,
    'items',coalesce((select jsonb_agg(to_jsonb(p)) from page_rows p),'[]'::jsonb)) into result;
  return result;
end; $$;

revoke all on function public.control_year_snapshot(integer) from public,anon;
grant execute on function public.control_year_snapshot(integer) to authenticated;
revoke all on function public.list_control_cases_for_year(integer,text,text,text,text,integer,integer) from public,anon;
grant execute on function public.list_control_cases_for_year(integer,text,text,text,text,integer,integer) to authenticated;
notify pgrst,'reload schema';
commit;
