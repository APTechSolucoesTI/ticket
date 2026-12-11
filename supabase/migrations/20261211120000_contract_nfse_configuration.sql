alter table apticket.contracts
  add column nfse_national_tax_code text,
  add column nfse_municipal_tax_code text,
  add column nfse_nbs_code text,
  add column nfse_service_description text,
  add column nfse_service_municipality_code text,
  add column nfse_service_country_code text,
  add column nfse_iss_taxation text,
  add column nfse_iss_withholding text,
  add constraint contracts_nfse_billing_type_check check (
    billing_type = 'service_invoice' or num_nonnulls(
      nfse_national_tax_code, nfse_municipal_tax_code, nfse_nbs_code,
      nfse_service_description, nfse_service_municipality_code,
      nfse_service_country_code, nfse_iss_taxation, nfse_iss_withholding
    ) = 0
  ),
  add constraint contracts_nfse_configuration_check check (
    (nfse_national_tax_code is null or nfse_national_tax_code ~ '^[0-9]{6}$')
    and (nfse_municipal_tax_code is null or nfse_municipal_tax_code ~ '^[0-9]{3}$')
    and (nfse_nbs_code is null or nfse_nbs_code ~ '^[0-9]{9}$')
    and (
      nfse_service_description is null
      or (char_length(nfse_service_description) <= 2000 and nfse_service_description ~ '[^[:space:]]')
    )
    and (nfse_service_municipality_code is null or nfse_service_municipality_code ~ '^[0-9]{7}$')
    and (
      nfse_service_country_code is null
      or (nfse_service_country_code ~ '^[A-Z]{2}$' and nfse_service_country_code <> 'BR')
    )
    and num_nonnulls(nfse_service_municipality_code, nfse_service_country_code) <= 1
    and (nfse_iss_taxation is null or nfse_iss_taxation in ('1', '2', '3', '4'))
    and (nfse_iss_withholding is null or nfse_iss_withholding in ('1', '2', '3'))
  );

create function apticket_finance_private.clear_contract_nfse_configuration()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  new.nfse_national_tax_code := null;
  new.nfse_municipal_tax_code := null;
  new.nfse_nbs_code := null;
  new.nfse_service_description := null;
  new.nfse_service_municipality_code := null;
  new.nfse_service_country_code := null;
  new.nfse_iss_taxation := null;
  new.nfse_iss_withholding := null;
  return new;
end;
$$;

revoke all on function apticket_finance_private.clear_contract_nfse_configuration()
  from public, anon, authenticated, service_role;

create trigger clear_contract_nfse_configuration
before update of billing_type on apticket.contracts
for each row
when (old.billing_type = 'service_invoice' and new.billing_type <> 'service_invoice')
execute function apticket_finance_private.clear_contract_nfse_configuration();
