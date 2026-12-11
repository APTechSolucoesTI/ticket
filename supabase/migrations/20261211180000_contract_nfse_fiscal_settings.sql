alter table apticket.operating_companies
  add column nfse_simples_nacional text
    check (nfse_simples_nacional in ('1', '2', '3')),
  add column nfse_approximate_tax_percentage numeric(5,2)
    check (nfse_approximate_tax_percentage between 0 and 100);

alter table apticket.contracts
  add column nfse_tax_parameters jsonb,
  add constraint contracts_nfse_tax_parameters_check check (
    nfse_tax_parameters is null
    or (
      billing_type = 'service_invoice'
      and jsonb_typeof(nfse_tax_parameters) = 'object'
      and not jsonb_path_exists(nfse_tax_parameters, '$.* ? (@.type() != "string")')
      and nfse_tax_parameters - array[
        'issRate', 'issImmunity', 'issSuspension', 'issSuspensionProcess', 'municipalBenefit',
        'pisCofinsCst', 'pisCofinsWithholding', 'approximateTaxPercentage', 'ibsCbsCst',
        'ibsCbsClassification', 'ibsCbsOperation', 'purpose', 'finalConsumer', 'recipient',
        'presumedCredit', 'regularCst', 'regularClassification'
      ] = '{}'::jsonb
      and coalesce(nfse_tax_parameters->>'issRate' ~ '^[0-9]([.][0-9]{1,2})?$', true)
      and coalesce(nfse_tax_parameters->>'issImmunity' ~ '^[0-5]$', true)
      and coalesce(nfse_tax_parameters->>'issSuspension' ~ '^[12]$', true)
      and coalesce(nfse_tax_parameters->>'issSuspensionProcess' ~ '^[0-9]{30}$', true)
      and coalesce(nfse_tax_parameters->>'municipalBenefit' ~ '^[0-9]{14}$', true)
      and coalesce(nfse_tax_parameters->>'pisCofinsCst' ~ '^(0[0-9]|49|5[0-6]|6[0-7]|7[0-5]|9[89])$', true)
      and coalesce(nfse_tax_parameters->>'pisCofinsWithholding' ~ '^[0-9]$', true)
      and coalesce(nfse_tax_parameters->>'approximateTaxPercentage' ~ '^(100([.]0{1,2})?|[0-9]{1,2}([.][0-9]{1,2})?)$', true)
      and coalesce(nfse_tax_parameters->>'ibsCbsCst' ~ '^[0-9]{3}$', true)
      and coalesce(nfse_tax_parameters->>'ibsCbsClassification' ~ '^[0-9]{6}$', true)
      and coalesce(nfse_tax_parameters->>'ibsCbsOperation' ~ '^[0-9]{6}$', true)
      and coalesce(nfse_tax_parameters->>'purpose' ~ '^0$', true)
      and coalesce(nfse_tax_parameters->>'finalConsumer' ~ '^[01]$', true)
      and coalesce(nfse_tax_parameters->>'recipient' ~ '^[01]$', true)
      and coalesce(nfse_tax_parameters->>'presumedCredit' ~ '^[0-9]{2}$', true)
      and coalesce(nfse_tax_parameters->>'regularCst' ~ '^[0-9]{3}$', true)
      and coalesce(nfse_tax_parameters->>'regularClassification' ~ '^[0-9]{6}$', true)
    )
  );

create function apticket_finance_private.clear_contract_nfse_parameters()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  new.nfse_tax_parameters := null;
  return new;
end;
$$;

revoke all on function apticket_finance_private.clear_contract_nfse_parameters()
  from public, anon, authenticated, service_role;

create trigger clear_contract_nfse_parameters
before update of billing_type on apticket.contracts
for each row
when (old.billing_type = 'service_invoice' and new.billing_type <> 'service_invoice')
execute function apticket_finance_private.clear_contract_nfse_parameters();
