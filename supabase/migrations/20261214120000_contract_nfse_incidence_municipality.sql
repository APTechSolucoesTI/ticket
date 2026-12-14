alter table apticket.contracts
  add column nfse_iss_incidence_municipality_code text,
  add constraint contracts_nfse_incidence_municipality_check check (
    nfse_iss_incidence_municipality_code is null
    or (
      billing_type = 'service_invoice'
      and nfse_iss_incidence_municipality_code ~ '^[0-9]{7}$'
    )
  );

create function apticket_finance_private.clear_contract_nfse_incidence_municipality()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  new.nfse_iss_incidence_municipality_code := null;
  return new;
end;
$$;

revoke all on function apticket_finance_private.clear_contract_nfse_incidence_municipality()
  from public, anon, authenticated, service_role;

create trigger clear_contract_nfse_incidence_municipality
before update of billing_type on apticket.contracts
for each row
when (old.billing_type = 'service_invoice' and new.billing_type <> 'service_invoice')
execute function apticket_finance_private.clear_contract_nfse_incidence_municipality();

notify pgrst, 'reload schema';
