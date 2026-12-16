begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, apticket, pg_catalog;
select plan(47);
-- National calendar is reference data, not part of a schema-only snapshot.
insert into apticket.feriados(tenant_id,data,nome,abrangencia)
values(null,'2026-09-07','Independência do Brasil','nacional') on conflict do nothing;

select is(
  apticket.calcular_vencimento_medicao(
    '2028-02-01',
    'fixo',
    31::smallint,
    '11000000-0000-0000-0000-000000000001'
  ),
  '2028-02-29'::date,
  'vencimento fixo limita o dia ao último dia de fevereiro'
);

select is(
  apticket.calcular_vencimento_medicao(
    '2026-01-01',
    'fixo',
    31::smallint,
    '11000000-0000-0000-0000-000000000001'
  ),
  '2026-01-31'::date,
  'vencimento fixo aceita o dia 31'
);

select throws_ok(
  $$select apticket.calcular_vencimento_medicao(
    '2026-01-01',
    'fixo',
    32::smallint,
    '11000000-0000-0000-0000-000000000001'
  )$$,
  '22023',
  'O dia de vencimento deve estar entre 1 e 31.',
  'vencimento rejeita dias acima de 31'
);

select is(
  apticket.calcular_vencimento_medicao(
    '2026-09-01',
    'util',
    5::smallint,
    '11000000-0000-0000-0000-000000000001'
  ),
  '2026-09-08'::date,
  'quinto dia útil ignora fim de semana e feriado nacional'
);

select is(
  apticket.calcular_vencimento_medicao(
    '2026-12-01',
    'util',
    30::smallint,
    '11000000-0000-0000-0000-000000000001'
  ),
  '2027-01-13'::date,
  'contagem de dias úteis suporta mudança de ano'
);

insert into apticket.tenants (id, name, slug)
values ('11000000-0000-0000-0000-000000000001', 'Tenant teste medição', 'tenant-teste-medicao');

insert into apticket.profiles (id, tenant_id, name, email, is_active)
values (
  '12000000-0000-0000-0000-000000000001',
  '11000000-0000-0000-0000-000000000001',
  'Administrador de teste',
  'medicoes@example.test',
  true
);

insert into apticket.operating_companies (id, tenant_id, legal_name, tax_id)
values (
  '13000000-0000-0000-0000-000000000001',
  '11000000-0000-0000-0000-000000000001',
  'Empresa operadora de teste',
  '12345678000195'
);

insert into apticket.financial_access (
  tenant_id, user_id, operating_company_id, can_write
) values (
  '11000000-0000-0000-0000-000000000001',
  '12000000-0000-0000-0000-000000000001',
  '13000000-0000-0000-0000-000000000001',
  true
);

insert into apticket.user_roles (user_id, tenant_id, role_id)
select
  '12000000-0000-0000-0000-000000000001',
  '11000000-0000-0000-0000-000000000001',
  role.id
from apticket.roles as role
where role.tenant_id = '11000000-0000-0000-0000-000000000001'
  and role.name = 'Admin';

insert into apticket.companies (id, tenant_id, name)
values (
  '21000000-0000-0000-0000-000000000001',
  '11000000-0000-0000-0000-000000000001',
  'Cliente snapshot'
);

insert into apticket.contracts (id, tenant_id, company_id, status, starts_at, ends_at, billing_model, tipo_medicao, tipo_vencimento, dia_vencimento, emite_nf, emite_boleto, equipment_tiers, monthly_value, financial_category_id, cost_center_id, operating_company_id) values ('31000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'active', '2026-01-01', '2027-12-31', 'per_equipment', 'mensal', 'fixo', 15, true, true, '[{"min":1,"max":10,"price":50}]', 0, apticket_appsec.category('11000000-0000-0000-0000-000000000001','inflow'), apticket_appsec.cost_center('11000000-0000-0000-0000-000000000001'), apticket_appsec.contract_operator('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001')), ('31000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'active', '2026-01-01', '2027-12-31', 'per_service', 'trimestral', 'util', 5, false, true, '[]', 0, apticket_appsec.category('11000000-0000-0000-0000-000000000001','inflow'), apticket_appsec.cost_center('11000000-0000-0000-0000-000000000001'), apticket_appsec.contract_operator('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001')), ('31000000-0000-0000-0000-000000000003', '11000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'active', '2026-01-01', '2027-12-31', 'hours_package', 'anual', 'fixo', 30, true, false, '[]', 300, apticket_appsec.category('11000000-0000-0000-0000-000000000001','inflow'), apticket_appsec.cost_center('11000000-0000-0000-0000-000000000001'), apticket_appsec.contract_operator('11000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001'));

update apticket.contracts
set service_items = '[{"reference":"SERV-01","description":"Monitoramento","quantity":2,"price":75}]',
    hours_monthly_quota = 20
where id in (
  '31000000-0000-0000-0000-000000000002',
  '31000000-0000-0000-0000-000000000003'
);

insert into apticket.equipments (id, tenant_id, company_id, name, asset_tag, status)
values
  (
    '41000000-0000-0000-0000-000000000001',
    '11000000-0000-0000-0000-000000000001',
    '21000000-0000-0000-0000-000000000001',
    'Servidor principal', 'EQ-001', 'active'
  ),
  (
    '41000000-0000-0000-0000-000000000002',
    '11000000-0000-0000-0000-000000000001',
    '21000000-0000-0000-0000-000000000001',
    'Estação financeira', 'EQ-002', 'active'
  );

insert into apticket.contract_equipments (tenant_id, contract_id, equipment_id)
values
  (
    '11000000-0000-0000-0000-000000000001',
    '31000000-0000-0000-0000-000000000001',
    '41000000-0000-0000-0000-000000000001'
  ),
  (
    '11000000-0000-0000-0000-000000000001',
    '31000000-0000-0000-0000-000000000001',
    '41000000-0000-0000-0000-000000000002'
  );

select set_config('request.jwt.claim.role', 'service_role', true);

select is(
  (
    select sum((resultado ->> 'erros')::integer)::integer
    from (
      values
        (apticket.gerar_medicoes_contrato('31000000-0000-0000-0000-000000000001', '2026-09-01', true)),
        (apticket.gerar_medicoes_contrato('31000000-0000-0000-0000-000000000002', '2026-09-01', true)),
        (apticket.gerar_medicoes_contrato('31000000-0000-0000-0000-000000000003', '2026-09-01', true))
    ) as execucoes(resultado)
  ),
  0,
  'motor gera medições de teste sem erros'
);

select is(
  (select count(*)::integer from apticket.medicoes_contrato where tenant_id = '11000000-0000-0000-0000-000000000001'),
  3,
  'gera uma medição para cada modelo de cobrança'
);

select is(
  (
    select count(distinct report_token)::integer
    from apticket.medicoes_contrato
    where tenant_id = '11000000-0000-0000-0000-000000000001'
  ),
  3,
  'cada medição recebe um token público exclusivo para o boletim'
);

select ok(
  exists (
    select 1
    from apticket.medicoes_contrato as measurement
    cross join lateral jsonb_array_elements(
      apticket.get_contract_measurement_report_by_token(measurement.report_token) -> 'items'
    ) as report_item
    where measurement.contrato_id = '31000000-0000-0000-0000-000000000001'
      and report_item ->> 'description' = 'Servidor principal - EQ-001'
  ),
  'boletim público retorna o snapshot dos itens medidos'
);

select is(
  (select count(*)::integer from apticket.medicao_itens where tenant_id = '11000000-0000-0000-0000-000000000001'),
  4,
  'grava itens detalhados dos três modelos'
);

select is(
  (select valor_total from apticket.medicoes_contrato where contrato_id = '31000000-0000-0000-0000-000000000001'),
  100.00::numeric,
  'calcula contrato por equipamento pela faixa e quantidade ativa'
);

select is(
  (select valor_total from apticket.medicoes_contrato where contrato_id = '31000000-0000-0000-0000-000000000002'),
  150.00::numeric,
  'calcula contrato por serviço pela quantidade e valor unitário'
);

select is(
  (select valor_total from apticket.medicoes_contrato where contrato_id = '31000000-0000-0000-0000-000000000003'),
  300.00::numeric,
  'calcula pacote de horas pelo valor fixo mensal'
);

select is(
  (select array_agg(numero_contrato order by numero_contrato) from apticket.contracts where tenant_id = '11000000-0000-0000-0000-000000000001'),
  array['000001/2026', '000002/2026', '000003/2026'],
  'numeração do contrato é sequencial por tenant'
);

update apticket.equipments
set name = 'Nome alterado depois da medição'
where id = '41000000-0000-0000-0000-000000000001';

select ok(
  exists (
    select 1 from apticket.medicao_itens
    where referencia_id = '41000000-0000-0000-0000-000000000001'
      and descricao like 'Servidor principal%'
  ),
  'descrição do item permanece como snapshot histórico'
);

select lives_ok(
  $$select apticket.gerar_medicoes_contrato(null, '2026-09-01', true)$$,
  'segunda execução da mesma competência é idempotente'
);

select is(
  (select count(*)::integer from apticket.medicoes_contrato where tenant_id = '11000000-0000-0000-0000-000000000001'),
  3,
  'idempotência impede medições duplicadas'
);

select ok(
  not has_table_privilege('authenticated', 'apticket.medicoes_contrato', 'UPDATE'),
  'usuário autenticado não altera diretamente o histórico'
);

select ok(
  not has_table_privilege('authenticated', 'apticket.medicao_itens', 'INSERT'),
  'usuário autenticado não insere itens diretamente'
);

select set_config('request.jwt.claims','{"sub":"12000000-0000-0000-0000-000000000001","tenant_id":"11000000-0000-0000-0000-000000000001","role":"authenticated","app":"apticket"}',true);
select set_config('request.jwt.claim.role', 'authenticated', true);

select lives_ok(
  $$select apticket.aprovar_medicao_contrato(
    (select id from apticket.medicoes_contrato
     where contrato_id = '31000000-0000-0000-0000-000000000001')
  )$$,
  'aprova medição gerada'
);

select is(
  (select status::text from apticket.medicoes_contrato
   where contrato_id = '31000000-0000-0000-0000-000000000001'),
  'aprovada',
  'aprovação atualiza o status da medição'
);

select is(
  (select count(*)::integer from apticket.contas_receber
   where contrato_id = '31000000-0000-0000-0000-000000000001'),
  1,
  'aprovação cria uma conta a receber'
);

select is(
  (select valor_original from apticket.contas_receber
   where contrato_id = '31000000-0000-0000-0000-000000000001'),
  100.00::numeric,
  'conta a receber preserva o valor total da medição'
);

select is(
  (select vencimento_em from apticket.contas_receber
   where contrato_id = '31000000-0000-0000-0000-000000000001'),
  (select data_vencimento from apticket.medicoes_contrato
   where contrato_id = '31000000-0000-0000-0000-000000000001'),
  'conta a receber usa o vencimento calculado no boletim'
);

select is(
  (select operating_company_id from apticket.contas_receber
   where contrato_id = '31000000-0000-0000-0000-000000000001'),
  '13000000-0000-0000-0000-000000000001'::uuid,
  'conta da medição recebe a única empresa operadora ativa da tenant'
);

select is(
  (
    select apticket.prepare_inter_charge(receivable.id, 'sandbox') ->> 'status'
    from apticket.contas_receber as receivable
    where receivable.contrato_id = '31000000-0000-0000-0000-000000000001'
  ),
  'blocked_homologation',
  'conta da medição pode preparar cobrança Inter'
);

select is(
  (
    select count(*)::integer
    from apticket.inter_charge_requests as request
    join apticket.contas_receber as receivable on receivable.id = request.receivable_id
    where receivable.medicao_id is not null
      and request.tenant_id = '11000000-0000-0000-0000-000000000001'
  ),
  1,
  'solicitação Inter preserva a origem por medição'
);

select lives_ok(
  $$select apticket.aprovar_medicao_contrato(
    (select id from apticket.medicoes_contrato
     where contrato_id = '31000000-0000-0000-0000-000000000001')
  )$$,
  'repetir aprovação é idempotente'
);

select is(
  (select count(*)::integer from apticket.contas_receber
   where contrato_id = '31000000-0000-0000-0000-000000000001'),
  1,
  'idempotência impede contas a receber duplicadas'
);

select lives_ok(
  $$select apticket.cancelar_medicao_contrato_confirmada(
    (select id from apticket.medicoes_contrato
     where contrato_id = '31000000-0000-0000-0000-000000000002'),
    'Cliente solicitou correção dos itens medidos.',
    '12000000-0000-0000-0000-000000000001',
    '11000000-0000-0000-0000-000000000001'
  )$$,
  'cancela medição com ator autorizado e justificativa'
);

select is(
  (select status::text from apticket.medicoes_contrato
   where contrato_id = '31000000-0000-0000-0000-000000000002'),
  'cancelada',
  'cancelamento atualiza o status da medição'
);

select is(
  (select justificativa_cancelamento from apticket.medicoes_contrato
   where contrato_id = '31000000-0000-0000-0000-000000000002'),
  'Cliente solicitou correção dos itens medidos.',
  'cancelamento registra a justificativa para auditoria'
);

select throws_ok(
  $$select apticket.aprovar_medicao_contrato(
    (select id from apticket.medicoes_contrato
     where contrato_id = '31000000-0000-0000-0000-000000000002')
  )$$,
  '22023',
  null,
  'medição cancelada não pode ser aprovada'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'apticket.atualizar_status_medicao_contrato(uuid, apticket.status_medicao_contrato)',
    'EXECUTE'
  ),
  'RPC genérica não permite burlar as transições'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'apticket.cancelar_medicao_contrato_confirmada(uuid, text, uuid, uuid)',
    'EXECUTE'
  ),
  'cancelamento confirmado fica restrito ao servidor'
);

select ok(
  has_function_privilege(
    'authenticated',
    'apticket.aprovar_medicao_contrato(uuid)',
    'EXECUTE'
  ),
  'usuário autenticado autorizado pode executar a aprovação'
);

select is(
  (select (apticket.cancelar_medicao_contrato_confirmada(
    id, 'Correção da medição aprovada.',
    '12000000-0000-0000-0000-000000000001', tenant_id
  )).status::text from apticket.medicoes_contrato
   where contrato_id = '31000000-0000-0000-0000-000000000001'),
  'cancelada', 'cancela a medição aprovada com cobrança a faturar'
);

select ok(
  (select status_cobranca = 'cancelado' and valor_aberto = 0
   from apticket.contas_receber where contrato_id = '31000000-0000-0000-0000-000000000001'),
  'cancela e zera o saldo da conta vinculada'
);

select ok(
  (select apticket.get_contract_measurement_report_by_token(report_token) is null
   from apticket.medicoes_contrato where contrato_id = '31000000-0000-0000-0000-000000000001'),
  'invalida o link público do boletim cancelado'
);

update apticket.contracts set billing_type = 'service_invoice'
where id = '31000000-0000-0000-0000-000000000001';

select is(
  (apticket.gerar_medicoes_contrato(
    '31000000-0000-0000-0000-000000000001', '2026-09-01', true
  ) ->> 'geradas')::integer,
  1, 'gera outra medição para a competência cancelada'
);

select lives_ok($$
  select apticket.aprovar_medicao_contrato(id) from apticket.medicoes_contrato
  where contrato_id = '31000000-0000-0000-0000-000000000001' and status = 'gerada'
$$, 'aprova a medição regenerada');

select is(
  (select apticket.reservar_emissao_nfse(tenant_id, aprovada_por, id, 'producao', 'DPS' || repeat('1', 42)) ->> 'reservada_agora'
    from apticket.medicoes_contrato where contrato_id = '31000000-0000-0000-0000-000000000001' and status = 'aprovada'),
  'true', 'reserva uma emissão fiscal por competência'
);

select is(
  (select apticket.reservar_emissao_nfse(tenant_id, aprovada_por, id, 'producao', 'DPS' || repeat('1', 41) || '2') ->> 'dps_id'
    from apticket.medicoes_contrato where contrato_id = '31000000-0000-0000-0000-000000000001' and status = 'aprovada'),
  'DPS' || repeat('1', 42), 'nova solicitação devolve a reserva original'
);

select is(
  (select apticket.consultar_emissao_nfse(tenant_id, id, 'producao', false) ->> 'status'
    from apticket.medicoes_contrato where contrato_id = '31000000-0000-0000-0000-000000000001' and status = 'aprovada'),
  'reservada', 'consulta a emissão sem incluir documentos fiscais'
);

select throws_ok($$
  select apticket.cancelar_medicao_contrato_confirmada(id, 'Correção da medição com emissão fiscal.', aprovada_por, tenant_id)
  from apticket.medicoes_contrato
  where contrato_id = '31000000-0000-0000-0000-000000000001' and status = 'aprovada'
$$, '22023', null, 'impede cancelar medição com emissão em produção por regularizar');

select ok(
  apticket.registrar_retorno_nfse(
    '11000000-0000-0000-0000-000000000001', 'producao', 'DPS' || repeat('1', 42), 'rejeitada', null, null),
  'registra rejeição sem liberar a competência'
);
select is(
  (select apticket.reservar_emissao_nfse(tenant_id, aprovada_por, id, 'producao', 'DPS' || repeat('1', 42)) ->> 'reservada_agora'
    from apticket.medicoes_contrato where contrato_id = '31000000-0000-0000-0000-000000000001' and status = 'aprovada'),
  'true', 'reenvia uma rejeição confirmada com o mesmo identificador'
);

select * from finish();
rollback;
