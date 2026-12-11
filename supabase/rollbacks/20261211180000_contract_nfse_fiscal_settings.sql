begin;
set local lock_timeout = '5s';
lock table apticket.contracts, apticket.operating_companies in access exclusive mode;

do $$
begin
  if exists (select from apticket.contracts where nfse_tax_parameters is not null)
    or exists (select from apticket.operating_companies
      where nfse_simples_nacional is not null or nfse_approximate_tax_percentage is not null) then
    raise exception using errcode = '55000', message = 'nfse_fiscal_settings_rollback_would_discard_data';
  end if;
end;
$$;

drop trigger clear_contract_nfse_parameters on apticket.contracts;
drop function apticket_finance_private.clear_contract_nfse_parameters();
alter table apticket.contracts
  drop constraint contracts_nfse_tax_parameters_check,
  drop column nfse_tax_parameters;
alter table apticket.operating_companies
  drop column nfse_simples_nacional,
  drop column nfse_approximate_tax_percentage;

notify pgrst, 'reload schema';
commit;
