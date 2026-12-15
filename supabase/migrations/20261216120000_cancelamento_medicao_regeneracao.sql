alter table apticket.medicoes_contrato
  drop constraint medicoes_contrato_contrato_competencia_key;

create unique index medicoes_contrato_competencia_ativa_key
  on apticket.medicoes_contrato (contrato_id, competencia)
  where status <> 'cancelada' and deleted_at is null;

do $migration$
declare
  v_definition text := pg_get_functiondef('apticket.gerar_medicoes_contrato(uuid,date,boolean)'::regprocedure);
  v_before text;
begin
  v_before := v_definition;
  v_definition := replace(v_definition,
    'where contrato_id = v_contrato.id' || chr(10) || '        and deleted_at is null;',
    'where contrato_id = v_contrato.id' || chr(10) || '        and deleted_at is null and status <> ''cancelada'';');
  if v_definition = v_before then
    raise exception 'Definição inesperada do ciclo de medição';
  end if;
  v_before := v_definition;
  v_definition := replace(v_definition,
    'where contrato_id = v_contrato.id and competencia = v_competencia',
    'where contrato_id = v_contrato.id and competencia = v_competencia and deleted_at is null and status <> ''cancelada''');
  if v_definition = v_before then
    raise exception 'Definição inesperada da geração de medição';
  end if;
  execute v_definition;

  v_before := pg_get_functiondef('apticket.get_contract_measurement_report_by_token(uuid)'::regprocedure);
  v_definition := replace(v_before, 'and m.deleted_at is null;',
    'and m.deleted_at is null and m.status <> ''cancelada'';');
  if v_definition = v_before then
    raise exception 'Definição inesperada do boletim de medição';
  end if;
  execute v_definition;
end;
$migration$;

create or replace function apticket.cancelar_medicao_contrato_confirmada(
  p_medicao_id uuid,
  p_justificativa text,
  p_actor_id uuid,
  p_tenant_id uuid
)
returns apticket.medicoes_contrato
language plpgsql
security definer
set search_path = pg_catalog, apticket
as $$
declare
  v_medicao apticket.medicoes_contrato;
  v_actor_nome text;
  v_conta apticket.contas_receber;
  v_justificativa text := btrim(coalesce(p_justificativa, ''));
begin
  if char_length(v_justificativa) not between 10 and 1000 then
    raise exception using errcode = '22023', message = 'A justificativa deve ter entre 10 e 1000 caracteres.';
  end if;

  select profile.name into v_actor_nome
  from apticket.profiles as profile
  where profile.id = p_actor_id
    and profile.tenant_id = p_tenant_id
    and profile.is_active;

  if v_actor_nome is null
    or not apticket.has_permission(p_actor_id, 'contratos', 'edit') then
    raise exception using errcode = '42501', message = 'Usuário sem permissão para cancelar a medição.';
  end if;

  select * into v_medicao
  from apticket.medicoes_contrato
  where id = p_medicao_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Medição não encontrada.';
  end if;

  if v_medicao.status = 'cancelada' then
    return v_medicao;
  end if;
  if v_medicao.status not in ('gerada', 'aprovada') then
    raise exception using errcode = '22023', message = 'Somente medições geradas ou aprovadas podem ser canceladas.';
  end if;

  select * into v_conta
  from apticket.contas_receber
  where medicao_id = p_medicao_id and tenant_id = p_tenant_id and deleted_at is null
  for update;

  if found and v_conta.status_cobranca <> 'cancelado' then
    if v_conta.status_cobranca <> 'a_faturar' or v_conta.valor_aberto <> v_conta.valor_original
      or exists (
        select from apticket.inter_charge_requests
        where receivable_id = v_conta.id and tenant_id = p_tenant_id
          and status in ('dispatching', 'submitted', 'uncertain')
      ) then
      raise exception using errcode = '22023',
        message = 'Regularize a cobrança vinculada no Financeiro antes de cancelar a medição.';
    end if;
    update apticket.contas_receber
      set status_cobranca = 'cancelado', valor_aberto = 0
      where id = v_conta.id and tenant_id = p_tenant_id;
  end if;

  update apticket.medicoes_contrato
  set status = 'cancelada',
      cancelada_em = now(),
      cancelada_por = p_actor_id,
      cancelada_por_nome = v_actor_nome,
      justificativa_cancelamento = v_justificativa
  where id = p_medicao_id
  returning * into v_medicao;

  return v_medicao;
end
$$;
notify pgrst, 'reload schema';
