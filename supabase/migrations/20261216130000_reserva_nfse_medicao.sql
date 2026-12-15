create table apticket_finance_private.nfse_emissoes (
  ambiente text not null check (ambiente in ('homologacao', 'producao')),
  tenant_id uuid not null,
  contrato_id uuid not null,
  competencia date not null check (extract(day from competencia) = 1),
  medicao_id uuid not null references apticket.medicoes_contrato(id) on delete restrict,
  usuario_id uuid not null,
  dps_id text not null check (dps_id ~ '^DPS[0-9]{7}(1[0-9]{14}|2[0-9A-Z]{14})[0-9]{20}$'),
  status text not null default 'reservada'
    check (status in ('reservada', 'autorizada', 'rejeitada', 'pendente_consulta')),
  chave_acesso text check (chave_acesso ~ '^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$'),
  xml_gzip_base64 text check (length(xml_gzip_base64) <= 2097152),
  criada_em timestamptz not null default now(),
  primary key (ambiente, contrato_id, competencia),
  unique (ambiente, dps_id),
  check ((status = 'autorizada') = (chave_acesso is not null and xml_gzip_base64 is not null))
);

alter table apticket_finance_private.nfse_emissoes enable row level security;
revoke all on apticket_finance_private.nfse_emissoes from public, anon, authenticated;
grant select, insert on apticket_finance_private.nfse_emissoes to service_role;

create function apticket.reservar_emissao_nfse(
  p_tenant_id uuid,
  p_usuario_id uuid,
  p_medicao_id uuid,
  p_ambiente text,
  p_dps_id text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_medicao apticket.medicoes_contrato;
  v_emissao apticket_finance_private.nfse_emissoes;
  v_nova boolean;
begin
  if not exists (
    select from apticket.profiles
    where id = p_usuario_id and tenant_id = p_tenant_id and is_active
  ) or not coalesce(apticket.has_permission(p_usuario_id, 'contratos', 'edit'), false) then
    raise exception using errcode = '42501', message = 'Sem permissão para emitir NFS-e nesta empresa.';
  end if;

  select * into v_medicao
    from apticket.medicoes_contrato
    where id = p_medicao_id and tenant_id = p_tenant_id and deleted_at is null
    for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Medição não encontrada.';
  end if;

  if v_medicao.status <> 'aprovada' or v_medicao.billing_type <> 'service_invoice'
    or v_medicao.valor_total <= 0 then
    raise exception using errcode = '22023', message = 'Medição indisponível para emissão de NFS-e.';
  end if;

  insert into apticket_finance_private.nfse_emissoes (
    ambiente, tenant_id, contrato_id, competencia, medicao_id, usuario_id, dps_id
  ) values (
    p_ambiente, v_medicao.tenant_id, v_medicao.contrato_id, v_medicao.competencia,
    v_medicao.id, p_usuario_id, p_dps_id
  )
  on conflict (ambiente, contrato_id, competencia) do nothing
  returning * into v_emissao;
  v_nova := found;

  if not v_nova then
    select * into strict v_emissao
      from apticket_finance_private.nfse_emissoes
      where ambiente = p_ambiente and tenant_id = p_tenant_id
        and contrato_id = v_medicao.contrato_id and competencia = v_medicao.competencia;
  end if;

  return jsonb_build_object(
    'reservada_agora', v_nova,
    'dps_id', v_emissao.dps_id,
    'status', v_emissao.status,
    'chave_acesso', v_emissao.chave_acesso
  );
end;
$$;

revoke all on function apticket.reservar_emissao_nfse(uuid, uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function apticket.reservar_emissao_nfse(uuid, uuid, uuid, text, text)
  to service_role;

create function apticket.registrar_retorno_nfse(
  p_tenant_id uuid,
  p_ambiente text,
  p_dps_id text,
  p_status text,
  p_chave_acesso text,
  p_xml_gzip_base64 text
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  if p_status is null or p_status not in ('autorizada', 'rejeitada', 'pendente_consulta')
    or (p_status = 'autorizada') <> (p_chave_acesso is not null)
    or (p_status = 'autorizada') <> (p_xml_gzip_base64 is not null) then
    raise exception using errcode = '22023', message = 'Retorno de NFS-e inválido.';
  end if;

  update apticket_finance_private.nfse_emissoes
    set status = p_status, chave_acesso = p_chave_acesso, xml_gzip_base64 = p_xml_gzip_base64
    where tenant_id = p_tenant_id and ambiente = p_ambiente and dps_id = p_dps_id
      and (status in ('reservada', 'pendente_consulta')
        or (status = p_status and chave_acesso is not distinct from p_chave_acesso
          and xml_gzip_base64 is not distinct from p_xml_gzip_base64));

  return found;
end;
$$;

grant update (status, chave_acesso, xml_gzip_base64) on apticket_finance_private.nfse_emissoes to service_role;
revoke all on function apticket.registrar_retorno_nfse(uuid, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function apticket.registrar_retorno_nfse(uuid, text, text, text, text, text)
  to service_role;

notify pgrst, 'reload schema';
