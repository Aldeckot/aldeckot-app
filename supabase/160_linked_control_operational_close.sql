-- Usa o vínculo técnico real também quando a OS nasceu do Flux/Controle TI.
begin;

create or replace function app.control_pending_flux(p_case_id uuid) returns jsonb
language sql stable security definer set search_path=public,app,pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'sentAt',f.send_date,
    'destination',f.destination_company,'reason',f.reason,
    'observations',f.notes) order by f.send_date desc,f.id),'[]'::jsonb)
  from public.flux_items f
  join public.control_cases c on c.id=p_case_id
  left join public.control_items ci on ci.id=c.control_item_id
  where f.movement='Envio' and f.reason='Manutenção'
    and f.status in ('Em Trânsito','Entregue','Recebido')
    and not exists(select 1 from public.flux_items r where r.return_of=f.id)
    and (exists(select 1 from public.operational_case_flux_links l
      where l.send_id=f.id and l.case_id=c.id)
      or ((f.inventory_item_id=ci.inventory_item_id
          or (f.source_module='inventory' and f.source_record_id=ci.inventory_item_id))
        and ci.inventory_item_id is not null)
      or (f.source_module='management' and
        f.source_record_id=ci.management_record_id and ci.management_record_id is not null)
      or (c.source_module='inventory' and
        (f.inventory_item_id=c.source_id or
          (f.source_module='inventory' and f.source_record_id=c.source_id))));
$$;

create or replace function app.guard_control_case_operational_close() returns trigger
language plpgsql security definer set search_path=public,app,pg_temp as $$
begin
  if new.ticket_state='Concluído' and old.ticket_state is distinct from 'Concluído'
    and old.followup_kind='maintenance'
    and (old.source_module in ('inventory','management') or
      exists(select 1 from public.control_items ci where ci.id=old.control_item_id
        and (ci.inventory_item_id is not null or ci.management_record_id is not null)))
    and coalesce(current_setting('app.operational_case_completion',true),'')<>old.id::text then
    raise exception 'Conclua o chamado pelo fluxo operacional para atualizar o equipamento e validar o Flux.';
  end if;
  return new;
end; $$;

create function public.control_case_operational_target(p_case_id uuid)
returns jsonb language plpgsql stable security definer
set search_path=public,app,pg_temp as $$
declare result jsonb;
begin
  if auth.uid() is null or not app.has_active_account() then
    raise exception 'Conta ativa necessária.';
  end if;
  select jsonb_build_object('inventoryItemId',ci.inventory_item_id,
    'managementRecordId',ci.management_record_id,
    'status',coalesce(i.status,m.payload->>'status',''),
    'canRegularize',app.is_admin(),
    'location',coalesce(i.location,m.payload->>'location',''),
    'sector',coalesce(i.sector,m.payload->>'sector',ci.sector,''))
  into result
  from public.control_cases c join public.control_items ci on ci.id=c.control_item_id
  left join public.inventory_items i on i.id=ci.inventory_item_id
  left join public.module_records m on m.id=ci.management_record_id
  where c.id=p_case_id and c.table_id is not null
    and coalesce(app.can_manage_module_table(c.table_id,'control','read'),false);
  if result is null then raise exception 'Chamado indisponível.'; end if;
  return result;
end; $$;
revoke all on function public.control_case_operational_target(uuid) from public,anon;
grant execute on function public.control_case_operational_target(uuid) to authenticated;

create or replace function public.close_control_case_operational(
  p_case_id uuid, p_reason text, p_request_id uuid,
  p_open_task_ids uuid[], p_decision text,
  p_final_status text, p_target_location text, p_target_sector text,
  p_destination_reason text
) returns jsonb language plpgsql security definer
set search_path=public,app,pg_temp as $$
declare
  episode public.control_cases%rowtype;
  ticket public.control_items%rowtype;
  resolution public.control_case_resolutions%rowtype;
  item public.inventory_items%rowtype;
  computer public.module_records%rowtype;
  prior public.control_case_transitions%rowtype;
  pending jsonb;
  review jsonb;
  completion jsonb;
  closed jsonb;
  completion_id uuid;
  linked_send uuid;
  linked_return uuid;
  clean_location text := btrim(coalesce(p_target_location,''));
  clean_sector text := btrim(coalesce(p_target_sector,''));
  clean_destination_reason text := btrim(coalesce(p_destination_reason,''));
begin
  if auth.uid() is null or not app.has_active_account() or
    p_case_id is null or p_request_id is null or
    p_final_status not in ('Ativo','Reserva') or
    char_length(btrim(coalesce(p_reason,''))) not between 3 and 2000 or
    char_length(clean_destination_reason) not between 5 and 500 or
    clean_location='' or clean_sector='' or
    char_length(clean_location)>160 or char_length(clean_sector)>160 then
    raise exception 'Informe a condição final, Local, Setor e motivo do destino.';
  end if;
  perform pg_advisory_xact_lock(hashtext('control-formal-close'),hashtext(p_case_id::text));
  select * into episode from public.control_cases where id=p_case_id for update;
  if episode.id is null or episode.control_item_id is null then
    raise exception 'Chamado sem equipamento técnico vinculado.';
  end if;
  select * into ticket from public.control_items
    where id=episode.control_item_id for update;
  if ticket.id is null then raise exception 'Equipamento técnico não encontrado.'; end if;
  if episode.followup_kind<>'maintenance' or
    (ticket.inventory_item_id is null and ticket.management_record_id is null) or
    (ticket.inventory_item_id is not null and ticket.management_record_id is not null) then
    raise exception 'Este tipo de chamado usa o fluxo específico de conclusão.';
  end if;
  if not coalesce(app.can_manage_module_table(episode.table_id,'control','update'),false) then
    raise exception 'Sem permissão para concluir este chamado.';
  end if;
  select * into prior from public.control_case_transitions where request_id=p_request_id;
  if found then
    if prior.case_id<>p_case_id or prior.next_state<>'Concluído' or
      prior.reason<>btrim(p_reason) then
      raise exception 'Identificador de encerramento usado com outros dados.';
    end if;
    if not exists(select 1 from public.equipment_events e
      where e.source_module='control' and e.action='Manutenção concluída'
        and e.metadata->>'caseId'=p_case_id::text
        and e.metadata->>'finalStatus'=p_final_status
        and e.metadata->>'targetLocation'=clean_location
        and e.metadata->>'targetSector'=clean_sector
        and e.metadata->>'destinationReason'=clean_destination_reason) then
      raise exception 'Identificador de encerramento usado com outra condição ou destino.';
    end if;
    return jsonb_build_object('caseId',p_case_id,'eventId',prior.event_id,
      'alreadyApplied',true);
  end if;
  if episode.ticket_state<>'Resolvido' then
    raise exception 'Registre diagnóstico, solução e testes antes de fechar o chamado.';
  end if;
  select * into resolution from public.control_case_resolutions
    where case_id=p_case_id order by created_at desc,id desc limit 1;
  if resolution.id is null or
    char_length(btrim(coalesce(resolution.final_diagnosis,'')))<3 or
    char_length(btrim(coalesce(resolution.solution,'')))<3 or
    char_length(btrim(coalesce(resolution.tests,'')))<3 or
    resolution.final_condition is distinct from p_final_status then
    raise exception 'A resolução técnica e a condição final precisam estar completas e concordar com o encerramento.';
  end if;
  pending := app.control_pending_flux(p_case_id);
  if jsonb_array_length(pending)>0 then
    raise exception 'Retorno pendente no Flux. Registre o retorno antes de fechar o chamado. Envio: %',
      pending->0->>'id';
  end if;
  if ticket.inventory_item_id is not null then
    select * into item from public.inventory_items where id=ticket.inventory_item_id for update;
    if item.id is null or ticket.inventory_item_id is distinct from item.id or
      not coalesce(app.can_manage_module_table(item.table_id,'inventory','update'),false) then
      raise exception 'Vínculo ou permissão do Inventário inválido para este chamado.';
    end if;
  else
    select * into computer from public.module_records
      where id=ticket.management_record_id for update;
    if computer.id is null or
      not coalesce(app.can_manage_module_table(computer.table_id,'management','update'),false) then
      raise exception 'Vínculo ou permissão da Gestão TI inválido para este chamado.';
    end if;
  end if;
  perform set_config('app.operational_case_completion',p_case_id::text,true);
  completion_id := md5(p_request_id::text||':equipment')::uuid;
  if item.id is not null and app.inventory_tag_peripheral_type(item.tag) is not null then
    review := public.preview_control_peripheral_completion(ticket.id,p_final_status,
      clean_location,clean_sector);
    if review->>'blocked'='true' then raise exception '%',review->>'reason'; end if;
    completion := public.complete_control_peripheral_with_destination(
      ticket.id,p_final_status,clean_location,clean_sector,
      clean_destination_reason,review->>'token',completion_id,'{}'::jsonb);
  else
    if item.id is not null then
      update public.inventory_items set location=clean_location,sector=clean_sector
        where id=item.id and (location is distinct from clean_location
          or sector is distinct from clean_sector);
    end if;
    completion := public.complete_control_maintenance(ticket.id,p_final_status,
      completion_id,'{}'::jsonb);
  end if;
  closed := public.close_control_case_with_tasks(p_case_id,p_reason,p_request_id,
    p_open_task_ids,p_decision);
  if computer.id is not null then
    update public.module_records set payload=
      jsonb_set(jsonb_set(payload,'{location}',to_jsonb(clean_location),true),
        '{sector}',to_jsonb(clean_sector),true)
      where id=computer.id;
  end if;
  select l.send_id into linked_send from public.operational_case_flux_links l
    where l.case_id=p_case_id order by l.created_at desc limit 1;
  if linked_send is not null then
    select id into linked_return from public.flux_items where return_of=linked_send;
  end if;
  update public.equipment_events set metadata=metadata||jsonb_build_object(
    'caseId',p_case_id,'diagnosis',resolution.final_diagnosis,
    'solution',resolution.solution,'tests',resolution.tests,
    'technicalObservations',resolution.observations,
    'finalStatus',p_final_status,'destinationReason',clean_destination_reason,
    'targetLocation',clean_location,'targetSector',clean_sector,
    'fluxSendId',linked_send,'fluxReturnId',linked_return)
    where id=(completion->>'eventId')::uuid;
  if not found then raise exception 'A conclusão não gerou evento de histórico.'; end if;
  if linked_send is not null then
    insert into public.flux_item_logs(flux_item_id,action,message,event_id)
      values(linked_send,'update',left(format(
        'Controle TI: manutenção concluída. Chamado %s. Diagnóstico: %s. Solução: %s. Condição final: %s.',
        p_case_id,resolution.final_diagnosis,resolution.solution,p_final_status),500),
        (completion->>'eventId')::uuid);
    if linked_return is not null then
      insert into public.flux_item_logs(flux_item_id,action,message,event_id)
        values(linked_return,'update',left(format(
          'Controle TI: chamado %s concluído após retorno. Condição final: %s.',
          p_case_id,p_final_status),500),(completion->>'eventId')::uuid);
    end if;
  end if;
  perform set_config('app.operational_case_completion','',true);
  return closed||jsonb_build_object('completionEventId',completion->>'eventId',
    'equipmentStatus',p_final_status,'alreadyApplied',false);
end; $$;

notify pgrst,'reload schema';
commit;
