-- Regras de precedência da classificação operacional do Controle TI.
-- Aplicar após 137. Não reclassifica registros históricos.
-- Reversão: drop trigger control_status_situation_rules on public.control_items;
--          drop function app.apply_control_status_situation_rules();
begin;

create function app.apply_control_status_situation_rules()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare status_changed boolean;
begin
  if tg_op = 'INSERT' then
    status_changed := true;
  else
    status_changed := new.status is distinct from old.status;
  end if;
  -- Uma situação escolhida manualmente permanece em edições sem transição técnica.
  if status_changed then
    if new.status = 'Em manutenção' then
      new.operational_status := 'Em manutenção';
      -- Uma peça aguardada numa OS ativa continua aguardada ao iniciar manutenção.
      if tg_op = 'INSERT' then
        new.operational_situation := 'Aguardando verificação';
      elsif old.operational_situation is distinct from 'Aguardando peça' then
        new.operational_situation := 'Aguardando verificação';
      end if;
    elsif new.status = 'Aguardando avaliação' then
      new.operational_status := 'Em uso';
      new.operational_situation := 'Aguardando verificação';
    elsif new.status in ('Manutenção concluída', 'Verificação concluída') then
      new.operational_status := 'Concluído';
      new.operational_situation := 'Verificação concluída';
    elsif new.status = 'Descartado' then
      new.operational_status := 'Descartado';
      new.operational_situation := 'Cancelado';
    elsif new.status = 'Em uso' then
      new.operational_status := 'Em uso';
    end if;
  end if;
  if new.status in ('Manutenção concluída', 'Verificação concluída')
    and new.operational_situation is distinct from 'Verificação concluída' then
    raise exception 'Um atendimento concluído exige situação Verificação concluída.';
  end if;
  if new.status = 'Descartado'
    and new.operational_situation is distinct from 'Cancelado' then
    raise exception 'Um equipamento descartado exige situação Cancelado.';
  end if;
  if new.operational_status in ('Concluído', 'Descartado')
    and new.operational_situation in ('Aguardando verificação', 'Aguardando peça') then
    raise exception 'Um status terminal não pode manter situação de atendimento ativo.';
  end if;
  return new;
end;
$$;
create trigger control_status_situation_rules
  before insert or update of status, operational_status, operational_situation
  on public.control_items for each row
  execute function app.apply_control_status_situation_rules();
-- PostgreSQL escolhe gatilhos UPDATE OF pelas colunas do comando original.
-- Uma mudança só de status também pode alterar a classificação acima.
drop trigger control_board_classification_history on public.control_items;
create trigger control_board_classification_history
  after insert or update of status, operational_status, operational_situation
  on public.control_items for each row
  execute function app.record_control_board_classification();
commit;
