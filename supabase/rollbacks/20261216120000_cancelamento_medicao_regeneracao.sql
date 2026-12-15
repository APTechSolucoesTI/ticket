-- Refuse to discard historical measurements if the old uniqueness rule cannot be restored.
drop index apticket.medicoes_contrato_competencia_ativa_key;
alter table apticket.medicoes_contrato
  add constraint medicoes_contrato_contrato_competencia_key unique (contrato_id, competencia);

create or replace function apticket.gerar_medicoes_contrato(
  p_contrato_id uuid default null,
  p_competencia date default current_date,
  p_forcar boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, apticket
as $$
declare
  v_tenant_id uuid := apticket.current_tenant_id();
  v_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  );
  v_servico boolean := v_role = 'service_role';
  v_competencia date := date_trunc('month', coalesce(p_competencia, current_date))::date;
  v_contrato record;
  v_ultima_competencia date;
  v_intervalo_meses integer;
  v_elegivel boolean;
  v_medicao_id uuid;
  v_quantidade integer;
  v_valor_unitario numeric(14,2);
  v_valor_total numeric(14,2);
  v_data_vencimento date;
  v_processados integer := 0;
  v_geradas integer := 0;
  v_ignoradas integer := 0;
  v_erros integer := 0;
  v_detalhes jsonb := '[]'::jsonb;
begin
  if not v_servico then
    if auth.uid() is null or v_tenant_id is null then
      raise exception using errcode = '42501', message = 'Sessão inválida para gerar medições.';
    end if;

    if not apticket.has_permission(auth.uid(), 'contratos', 'edit') then
      raise exception using errcode = '42501', message = 'Sem permissão para gerar medições de contratos.';
    end if;
  end if;

  for v_contrato in
    select
      c.*,
      company.name as cliente_nome,
      contract_type.name as tipo_contrato_nome
    from apticket.contracts as c
    join apticket.companies as company on company.id = c.company_id
    left join apticket.contract_types as contract_type on contract_type.id = c.contract_type_id
    where c.status = 'active'
      and (p_contrato_id is null or c.id = p_contrato_id)
      and (v_servico or c.tenant_id = v_tenant_id)
      and c.starts_at <= (v_competencia + interval '1 month - 1 day')::date
      and date_trunc('month', c.ends_at)::date >= v_competencia
    order by c.tenant_id, c.created_at, c.id
  loop
    v_processados := v_processados + 1;

    begin
      select max(competencia)
      into v_ultima_competencia
      from apticket.medicoes_contrato
      where contrato_id = v_contrato.id
        and deleted_at is null;

      v_intervalo_meses := case v_contrato.tipo_medicao
        when 'mensal' then 1
        when 'trimestral' then 3
        when 'semestral' then 6
        when 'anual' then 12
        else null
      end;

      if p_forcar then
        v_elegivel := true;
      elsif v_contrato.tipo_medicao = 'unica' then
        v_elegivel := v_ultima_competencia is null and current_date >= v_contrato.starts_at;
      elsif v_ultima_competencia is null then
        v_elegivel := v_competencia >= date_trunc('month', v_contrato.starts_at)::date;
      else
        v_elegivel := v_competencia >= (v_ultima_competencia + make_interval(months => v_intervalo_meses))::date;
      end if;

      if not v_elegivel then
        v_ignoradas := v_ignoradas + 1;
        v_detalhes := v_detalhes || jsonb_build_array(jsonb_build_object(
          'contrato_id', v_contrato.id,
          'numero_contrato', v_contrato.numero_contrato,
          'resultado', 'fora_do_ciclo'
        ));
        continue;
      end if;

      if exists (
        select 1 from apticket.medicoes_contrato
        where contrato_id = v_contrato.id and competencia = v_competencia
      ) then
        v_ignoradas := v_ignoradas + 1;
        v_detalhes := v_detalhes || jsonb_build_array(jsonb_build_object(
          'contrato_id', v_contrato.id,
          'numero_contrato', v_contrato.numero_contrato,
          'resultado', 'ja_medida'
        ));
        continue;
      end if;

      if v_contrato.billing_model = 'per_equipment' then
        select count(*)::integer
        into v_quantidade
        from apticket.contract_equipments as link
        join apticket.equipments as equipment on equipment.id = link.equipment_id
        where link.contract_id = v_contrato.id
          and link.tenant_id = v_contrato.tenant_id
          and equipment.tenant_id = v_contrato.tenant_id
          and equipment.status = 'active';

        if v_quantidade = 0 then
          raise exception 'O contrato por equipamento não possui equipamentos ativos vinculados.';
        end if;

        select (tier ->> 'price')::numeric(14,2)
        into v_valor_unitario
        from jsonb_array_elements(v_contrato.equipment_tiers) as tier
        where v_quantidade between (tier ->> 'min')::integer and (tier ->> 'max')::integer
        order by (tier ->> 'min')::integer desc
        limit 1;

        if v_valor_unitario is null then
          raise exception 'A quantidade de equipamentos (%) não está coberta por uma faixa de preço.', v_quantidade;
        end if;

        v_valor_total := round(v_quantidade * v_valor_unitario, 2);
      elsif v_contrato.billing_model = 'per_service' then
        if jsonb_array_length(v_contrato.service_items) = 0 then
          raise exception 'O contrato por serviço não possui serviços vinculados.';
        end if;

        select coalesce(sum(
          coalesce((item ->> 'quantity')::numeric, 0)
          * coalesce((item ->> 'price')::numeric, 0)
        ), 0)::numeric(14,2)
        into v_valor_total
        from jsonb_array_elements(v_contrato.service_items) as item;
      elsif v_contrato.billing_model = 'hours_package' then
        v_valor_total := v_contrato.monthly_value::numeric(14,2);
      else
        raise exception 'Modelo de cobrança não suportado: %.', v_contrato.billing_model;
      end if;

      v_data_vencimento := apticket.calcular_vencimento_medicao(
        v_competencia,
        v_contrato.tipo_vencimento,
        v_contrato.dia_vencimento,
        v_contrato.tenant_id
      );

      insert into apticket.medicoes_contrato (
        tenant_id,
        contrato_id,
        numero_contrato,
        cliente_nome,
        tipo_contrato_nome,
        competencia,
        data_medicao,
        modelo_cobranca,
        valor_total,
        emite_nf,
        emite_boleto,
        data_vencimento
      ) values (
        v_contrato.tenant_id,
        v_contrato.id,
        v_contrato.numero_contrato,
        v_contrato.cliente_nome,
        v_contrato.tipo_contrato_nome,
        v_competencia,
        current_date,
        v_contrato.billing_model,
        v_valor_total,
        v_contrato.emite_nf,
        v_contrato.emite_boleto,
        v_data_vencimento
      )
      returning id into v_medicao_id;

      if v_contrato.billing_model = 'per_equipment' then
        insert into apticket.medicao_itens (
          tenant_id, medicao_id, tipo_item, referencia_id, referencia,
          descricao, quantidade, valor_unitario, valor_total
        )
        select
          v_contrato.tenant_id,
          v_medicao_id,
          'equipamento',
          equipment.id,
          coalesce(equipment.asset_tag, equipment.serial_number),
          concat_ws(' - ', equipment.name, nullif(equipment.asset_tag, ''), nullif(equipment.serial_number, '')),
          1,
          v_valor_unitario,
          v_valor_unitario
        from apticket.contract_equipments as link
        join apticket.equipments as equipment on equipment.id = link.equipment_id
        where link.contract_id = v_contrato.id
          and link.tenant_id = v_contrato.tenant_id
          and equipment.tenant_id = v_contrato.tenant_id
          and equipment.status = 'active'
        order by equipment.name, equipment.id;
      elsif v_contrato.billing_model = 'per_service' then
        insert into apticket.medicao_itens (
          tenant_id, medicao_id, tipo_item, referencia, descricao,
          quantidade, valor_unitario, valor_total
        )
        select
          v_contrato.tenant_id,
          v_medicao_id,
          'servico',
          nullif(item ->> 'reference', ''),
          coalesce(nullif(item ->> 'description', ''), nullif(item ->> 'reference', ''), 'Serviço vinculado'),
          (item ->> 'quantity')::numeric(10,2),
          (item ->> 'price')::numeric(14,2),
          round((item ->> 'quantity')::numeric * (item ->> 'price')::numeric, 2)
        from jsonb_array_elements(v_contrato.service_items) as item;
      else
        insert into apticket.medicao_itens (
          tenant_id, medicao_id, tipo_item, descricao,
          quantidade, valor_unitario, valor_total
        ) values (
          v_contrato.tenant_id,
          v_medicao_id,
          'pacote_horas',
          format('Pacote de %s horas', v_contrato.hours_monthly_quota),
          1,
          v_valor_total,
          v_valor_total
        );
      end if;

      v_geradas := v_geradas + 1;
      v_detalhes := v_detalhes || jsonb_build_array(jsonb_build_object(
        'contrato_id', v_contrato.id,
        'numero_contrato', v_contrato.numero_contrato,
        'medicao_id', v_medicao_id,
        'resultado', 'gerada',
        'valor_total', v_valor_total
      ));
    exception
      when unique_violation then
        v_ignoradas := v_ignoradas + 1;
        v_detalhes := v_detalhes || jsonb_build_array(jsonb_build_object(
          'contrato_id', v_contrato.id,
          'numero_contrato', v_contrato.numero_contrato,
          'resultado', 'ja_medida'
        ));
      when others then
        v_erros := v_erros + 1;
        v_detalhes := v_detalhes || jsonb_build_array(jsonb_build_object(
          'contrato_id', v_contrato.id,
          'numero_contrato', v_contrato.numero_contrato,
          'resultado', 'erro',
          'mensagem', sqlerrm,
          'codigo', sqlstate
        ));
    end;
  end loop;

  if p_contrato_id is not null and v_processados = 0 then
    raise exception using errcode = 'P0002', message = 'Contrato ativo e vigente não encontrado para a competência.';
  end if;

  return jsonb_build_object(
    'competencia', to_char(v_competencia, 'YYYY-MM-DD'),
    'processados', v_processados,
    'geradas', v_geradas,
    'ignoradas', v_ignoradas,
    'erros', v_erros,
    'detalhes', v_detalhes
  );
end
$$;

create or replace function apticket.get_contract_measurement_report_by_token(_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, apticket
as $$
  select jsonb_build_object(
    'report_number',
      'BM-' || replace(m.numero_contrato, '/', '-') || '-' || to_char(m.competencia, 'YYYYMM'),
    'generated_at', m.created_at,
    'measurement_date', m.data_medicao,
    'competence', m.competencia,
    'due_date', m.data_vencimento,
    'contract_number', m.numero_contrato,
    'client_name', m.cliente_nome,
    'contract_type_name', m.tipo_contrato_nome,
    'billing_model', m.modelo_cobranca,
    'status', m.status,
    'billing_type', m.billing_type,
    'collection_type', m.collection_type,
    'issues_invoice', m.emite_nf,
    'issues_bank_slip', m.emite_boleto,
    'total_value', m.valor_total,
    'tenant_name', tenant.name,
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'type', item.tipo_item,
            'reference', item.referencia,
            'description', item.descricao,
            'quantity', item.quantidade,
            'unit_value', item.valor_unitario,
            'total_value', item.valor_total
          )
          order by item.created_at, item.id
        )
        from apticket.medicao_itens as item
        where item.medicao_id = m.id
      ),
      '[]'::jsonb
    )
  )
  from apticket.medicoes_contrato as m
  join apticket.tenants as tenant on tenant.id = m.tenant_id
  where m.report_token = _token
    and m.deleted_at is null;
$$;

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

  if v_medicao.status <> 'gerada' then
    raise exception using errcode = '22023', message = 'Somente uma medição gerada pode ser cancelada.';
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
