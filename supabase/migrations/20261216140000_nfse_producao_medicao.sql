create function apticket.consultar_emissao_nfse(
  p_tenant_id uuid,
  p_medicao_id uuid,
  p_ambiente text,
  p_incluir_xml boolean default false
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'status', emissao.status,
    'dpsId', emissao.dps_id,
    'chave', emissao.chave_acesso,
    'xmlGzipBase64', case when p_incluir_xml then emissao.xml_gzip_base64 end
  )
  from apticket.medicoes_contrato medicao
  join apticket_finance_private.nfse_emissoes emissao
    on emissao.tenant_id = medicao.tenant_id
    and emissao.contrato_id = medicao.contrato_id
    and emissao.competencia = medicao.competencia
  where medicao.id = p_medicao_id
    and medicao.tenant_id = p_tenant_id
    and medicao.deleted_at is null
    and emissao.ambiente = p_ambiente;
$$;

revoke all on function apticket.consultar_emissao_nfse(uuid, uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function apticket.consultar_emissao_nfse(uuid, uuid, text, boolean)
  to service_role;

-- The existing cancellation and reservation functions both lock the measurement row.
do $migration$
declare
  v_definition text := pg_get_functiondef('apticket.cancelar_medicao_contrato_confirmada(uuid,text,uuid,uuid)'::regprocedure);
  v_marker text := '  select * into v_conta';
  v_guard text := $guard$  if exists (
    select from apticket_finance_private.nfse_emissoes
    where ambiente = 'producao' and tenant_id = p_tenant_id
      and contrato_id = v_medicao.contrato_id and competencia = v_medicao.competencia
      and status <> 'rejeitada'
  ) then
    raise exception using errcode = '22023',
      message = 'Existe uma emissão de NFS-e em produção para esta competência. Regularize a situação fiscal antes de cancelar a medição.';
  end if;

$guard$;
begin
  if strpos(v_definition, v_marker) = 0 then
    raise exception 'Definição inesperada do cancelamento de medição';
  end if;
  execute replace(v_definition, v_marker, v_guard || v_marker);
end;
$migration$;

do $migration$
declare
  v_definition text := pg_get_functiondef('apticket.reservar_emissao_nfse(uuid,uuid,uuid,text,text)'::regprocedure);
  v_marker text := '  return jsonb_build_object(';
  v_retry text := $retry$  if not v_nova and v_emissao.status = 'rejeitada' and p_dps_id = v_emissao.dps_id then
    update apticket_finance_private.nfse_emissoes
      set status = 'reservada', medicao_id = p_medicao_id, usuario_id = p_usuario_id
      where ambiente = p_ambiente and tenant_id = p_tenant_id
        and dps_id = p_dps_id and status = 'rejeitada'
      returning * into v_emissao;
    v_nova := found;
  end if;

$retry$;
begin
  if strpos(v_definition, v_marker) = 0 then
    raise exception 'Definição inesperada da reserva de NFS-e';
  end if;
  execute replace(v_definition, v_marker, v_retry || v_marker);
end;
$migration$;
grant update (medicao_id, usuario_id) on apticket_finance_private.nfse_emissoes to service_role;

notify pgrst, 'reload schema';
