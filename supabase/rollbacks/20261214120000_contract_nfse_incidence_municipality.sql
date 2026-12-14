begin;
set local lock_timeout = '5s';
lock table apticket.contracts in access exclusive mode;

do $$
begin
  if exists (
    select from apticket.contracts where nfse_iss_incidence_municipality_code is not null
  ) then
    raise exception using errcode = '55000', message = 'nfse_incidence_municipality_rollback_would_discard_data';
  end if;
end;
$$;

drop trigger clear_contract_nfse_incidence_municipality on apticket.contracts;
drop function apticket_finance_private.clear_contract_nfse_incidence_municipality();
alter table apticket.contracts
  drop constraint contracts_nfse_incidence_municipality_check,
  drop column nfse_iss_incidence_municipality_code;

notify pgrst, 'reload schema';
commit;
