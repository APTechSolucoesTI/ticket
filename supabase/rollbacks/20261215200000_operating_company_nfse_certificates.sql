begin;
set local lock_timeout = '5s';
lock table apticket.operating_company_nfse_certificates in access exclusive mode;

do $$
begin
  if exists (select from apticket.operating_company_nfse_certificates) then
    raise exception using errcode = '55000', message = 'certificate_rollback_would_discard_credentials';
  end if;
end;
$$;

drop table apticket.operating_company_nfse_certificates;

notify pgrst, 'reload schema';
commit;
