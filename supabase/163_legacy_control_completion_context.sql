-- Corrige a regularização legada para usar o contexto transacional da conclusão.
begin;

create or replace function public.regularize_closed_control_inventory(
  p_case_id uuid,p_reason text,p_request_id uuid
) returns jsonb language plpgsql security definer
set search_path=public,app,pg_temp as $$
declare
  episode public.control_cases%rowtype;
  ticket public.control_items%rowtype;
  item public.inventory_items%rowtype;
  resolution public.control_case_resolutions%rowtype;
  existing public.equipment_events%rowtype;
  event_id uuid;
  message_text text;
begin
  if not app.is_admin() or p_case_id is null or p_request_id is null
    or char_length(btrim(coalesce(p_reason,''))) not between 5 and 500 then
    raise exception 'Administrador, chamado e justificativa de 5 a 500 caracteres são obrigatórios.';
  end if;
  perform pg_advisory_xact_lock(hashtext('control-formal-close'),hashtext(p_case_id::text));
  select * into existing from public.equipment_events
    where source_module='control' and source_event_key='legacy-regularization:'||p_request_id::text;
  if found then
    if existing.metadata->>'caseId'<>p_case_id::text or
      existing.metadata->>'reason'<>btrim(p_reason) then
      raise exception 'Identificador de regularização já usado com outros dados.';
    end if;
    return jsonb_build_object('eventId',existing.id,'alreadyApplied',true);
  end if;
  select * into episode from public.control_cases where id=p_case_id for update;
  select * into ticket from public.control_items where id=episode.control_item_id for update;
  select * into item from public.inventory_items where id=ticket.inventory_item_id for update;
  select * into resolution from public.control_case_resolutions
    where case_id=p_case_id order by created_at desc,id desc limit 1;
  if episode.id is null or episode.ticket_state<>'Concluído'
    or episode.followup_kind<>'maintenance' or item.id is null
    or item.status not in ('Manutenção',resolution.final_condition)
    or ticket.status not in ('Em manutenção','Manutenção concluída')
    or (item.status=resolution.final_condition and ticket.status='Manutenção concluída')
    or resolution.final_condition not in ('Ativo','Reserva')
    or char_length(btrim(coalesce(resolution.final_diagnosis,'')))<3
    or not coalesce(app.can_manage_module_table(item.table_id,'inventory','update'),false)
    or exists(select 1 from public.control_cases newer
      join public.control_items ni on ni.id=newer.control_item_id
      where ni.inventory_item_id=item.id and newer.opened_at>episode.opened_at)
    or exists(select 1 from public.control_cases oc
      join public.control_items oi on oi.id=oc.control_item_id
      where oi.inventory_item_id=item.id and oc.ticket_state not in ('Concluído','Cancelado')) then
    raise exception 'O histórico, a condição ou o vínculo não permite regularização automática segura.';
  end if;
  if jsonb_array_length(app.inventory_operational_pending(item.id)->'flux')>0 then
    raise exception 'Retorno físico pendente no Flux. Confirme o retorno antes de regularizar.';
  end if;
  event_id:=gen_random_uuid();
  message_text:=left(format('Regularização autorizada da conclusão do chamado %s. Inventário: %s → %s; Controle TI: %s → Manutenção concluída. Motivo: %s.',
    p_case_id,item.status,resolution.final_condition,ticket.status,btrim(p_reason)),500);
  insert into public.equipment_events(source_module,source_event_key,source_id,
    inventory_item_id,action,previous_status,new_status,previous_location,new_location,
    affected_modules,processing_result,metadata,actor_id,id)
    values('control','legacy-regularization:'||p_request_id::text,ticket.id,item.id,
      'Regularização de conclusão legada',item.status,resolution.final_condition,
      item.location,item.location,jsonb_build_array('control','inventory'),
      jsonb_build_object('status','applied'),
      jsonb_build_object('caseId',p_case_id,'reason',btrim(p_reason),
        'diagnosis',resolution.final_diagnosis,'resolutionId',resolution.id,
        'controlStatusBefore',ticket.status,'controlStatusAfter','Manutenção concluída'),
      auth.uid(),event_id);
  perform set_config('app.control_completion_event',event_id::text,true);
  perform set_config('app.control_completion_skip_log_copy','on',true);
  perform set_config('app.flux_technical_sync','legacy-control-regularization',true);
  if item.status is distinct from resolution.final_condition then
    update public.inventory_items set status=resolution.final_condition where id=item.id;
  end if;
  if ticket.status is distinct from 'Manutenção concluída' then
    update public.control_items set status='Manutenção concluída' where id=ticket.id;
    insert into public.control_item_logs(control_item_id,action,message,event_id)
      values(ticket.id,'update',message_text,event_id);
    insert into public.sync_events(module,operation,details,event_id)
      values('control','update',jsonb_build_object('itemId',ticket.id,
        'status','Manutenção concluída','description',message_text),event_id);
  end if;
  insert into public.inventory_item_logs(inventory_item_id,action,message,event_id)
    values(item.id,'update',message_text,event_id);
  insert into public.equipment_event_effects(event_id,module,status,attempts,processed_at)
    values(event_id,'control','applied',1,now()),(event_id,'inventory','applied',1,now());
  if item.status is distinct from resolution.final_condition then
    insert into public.sync_events(module,operation,details,event_id)
      values('inventory','update',jsonb_build_object('itemId',item.id,
        'status',resolution.final_condition,'description',message_text),event_id);
  end if;
  perform set_config('app.flux_technical_sync','',true);
  perform set_config('app.control_completion_skip_log_copy','',true);
  perform set_config('app.control_completion_event','',true);
  return jsonb_build_object('eventId',event_id,'alreadyApplied',false,
    'equipmentStatus',resolution.final_condition);
end; $$;
revoke all on function public.regularize_closed_control_inventory(uuid,text,uuid) from public,anon;
grant execute on function public.regularize_closed_control_inventory(uuid,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
