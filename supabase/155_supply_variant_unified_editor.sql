-- Mínimo e referência da imagem de variação sincronizada mudam no mesmo commit.
begin;
create function public.supply_save_inventory_variant_presentation(
  p_variant_id uuid,p_minimum_stock integer,p_image_path text,
  p_expected_updated_at timestamptz,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=public,app,pg_temp as $$
declare
  variant public.supply_variants%rowtype;
  saved public.supply_variants%rowtype;
  prior public.equipment_events%rowtype;
  request_hash text;
begin
  if auth.uid() is null or not coalesce(app.is_admin(),false) or
    p_variant_id is null or p_request_id is null or
    p_minimum_stock is null or p_minimum_stock<0 then
    raise exception 'Dados ou permissão inválidos para editar a variação.';
  end if;
  request_hash:=md5(concat_ws('|',p_variant_id,p_minimum_stock,
    coalesce(p_image_path,''),p_expected_updated_at));
  perform pg_advisory_xact_lock(91550,hashtext(p_request_id::text));
  select * into prior from public.equipment_events
    where source_module='supplies' and
      source_event_key='variant-presentation:'||p_request_id::text;
  if prior.id is not null then
    if prior.actor_id is distinct from auth.uid() or
      prior.metadata->>'requestHash' is distinct from request_hash then
      raise exception 'Identificador de edição reutilizado com outros dados.';
    end if;
    select * into saved from public.supply_variants where id=p_variant_id;
    return jsonb_build_object('item',to_jsonb(saved),'alreadyApplied',true);
  end if;
  select * into variant from public.supply_variants where id=p_variant_id for update;
  if variant.id is null or variant.inventory_variant_key is null or
    p_expected_updated_at is null or
    variant.updated_at is distinct from p_expected_updated_at then
    raise exception 'A variação mudou desde a abertura. Reabra e confira antes de salvar.';
  end if;
  if p_image_path is not null and (p_image_path !~ '^[a-f0-9-]{36}/[a-f0-9-]{36}\.(png|jpg|jpeg|webp)$'
    or length(p_image_path)>100 or split_part(p_image_path,'/',1)<>p_variant_id::text) then
    raise exception 'Caminho da imagem inválido.';
  end if;
  if variant.minimum_stock is distinct from p_minimum_stock then
    perform public.supply_set_inventory_variant_minimum(p_variant_id,p_minimum_stock);
  end if;
  if variant.image_path is distinct from p_image_path then
    perform public.supply_set_image('variant',p_variant_id,p_image_path);
  end if;
  select * into saved from public.supply_variants where id=p_variant_id;
  insert into public.equipment_events(source_module,source_event_key,source_id,
    action,affected_modules,metadata,actor_id)
    values('supplies','variant-presentation:'||p_request_id::text,p_variant_id,
      'Variação atualizada','["supplies"]'::jsonb,
      jsonb_build_object('operationId',p_request_id,'requestHash',request_hash,
        'previous',jsonb_build_object('minimumStock',variant.minimum_stock,
          'imagePath',variant.image_path),
        'next',jsonb_build_object('minimumStock',saved.minimum_stock,
          'imagePath',saved.image_path)),auth.uid());
  return jsonb_build_object('item',to_jsonb(saved),'alreadyApplied',false);
end; $$;
revoke all on function public.supply_save_inventory_variant_presentation(
  uuid,integer,text,timestamptz,uuid) from public,anon;
grant execute on function public.supply_save_inventory_variant_presentation(
  uuid,integer,text,timestamptz,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
