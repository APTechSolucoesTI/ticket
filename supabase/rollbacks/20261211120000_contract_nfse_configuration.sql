begin;
set local lock_timeout = '5s';

lock table apticket.contracts in access exclusive mode;

do $$
begin
  if exists (
    select 1 from apticket.contracts
    where num_nonnulls(
      nfse_national_tax_code, nfse_municipal_tax_code, nfse_nbs_code,
      nfse_service_description, nfse_service_municipality_code,
      nfse_service_country_code, nfse_iss_taxation, nfse_iss_withholding
    ) > 0
  ) then
    raise exception using errcode = '55000', message = 'contract_nfse_rollback_would_discard_data';
  end if;
end;
$$;

drop trigger clear_contract_nfse_configuration on apticket.contracts;
drop function apticket_finance_private.clear_contract_nfse_configuration();

alter table apticket.contracts
  drop constraint contracts_nfse_billing_type_check,
  drop constraint contracts_nfse_configuration_check,
  drop column nfse_national_tax_code,
  drop column nfse_municipal_tax_code,
  drop column nfse_nbs_code,
  drop column nfse_service_description,
  drop column nfse_service_municipality_code,
  drop column nfse_service_country_code,
  drop column nfse_iss_taxation,
  drop column nfse_iss_withholding;

notify pgrst, 'reload schema';
commit;
