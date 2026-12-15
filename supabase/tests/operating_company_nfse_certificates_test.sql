begin;
set local search_path=extensions,public,apticket,pg_catalog;
select plan(8);

insert into apticket.tenants(id,name,slug) values
  ('a1100000-0000-4000-8000-000000000001','NFS-e A1 A','nfse-a1-test-a'),
  ('a1100000-0000-4000-8000-000000000002','NFS-e A1 B','nfse-a1-test-b');
insert into apticket.operating_companies(id,tenant_id,legal_name) values
  ('a1300000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001','Operadora A1 A'),
  ('a1300000-0000-4000-8000-000000000002','a1100000-0000-4000-8000-000000000002','Operadora A1 B');

set local role service_role;
select lives_ok($$
  insert into apticket.operating_company_nfse_certificates
    (operating_company_id,tenant_id,certificate_tax_id,expires_at,encrypted_bundle,updated_by)
  values ('a1300000-0000-4000-8000-000000000001','a1100000-0000-4000-8000-000000000001',
    '12345678000195','2099-01-01T00:00:00Z','synthetic-ciphertext','a1200000-0000-4000-8000-000000000001')
$$,'backend can store a certificate for its company');
select throws_ok($$
  insert into apticket.operating_company_nfse_certificates
    (operating_company_id,tenant_id,certificate_tax_id,expires_at,encrypted_bundle,updated_by)
  values ('a1300000-0000-4000-8000-000000000002','a1100000-0000-4000-8000-000000000001',
    '12345678000195','2099-01-01T00:00:00Z','synthetic-ciphertext','a1200000-0000-4000-8000-000000000001')
$$,'23503',null,'backend cannot link a certificate across tenants');
select is((select count(*) from apticket.operating_company_nfse_certificates),1::bigint,
  'backend can retrieve the stored record');

set local role authenticated;
select throws_ok($$select * from apticket.operating_company_nfse_certificates$$,
  '42501',null,'authenticated clients cannot read certificate data');
select throws_ok($$insert into apticket.operating_company_nfse_certificates default values$$,
  '42501',null,'authenticated clients cannot create certificate records');
select throws_ok($$update apticket.operating_company_nfse_certificates set encrypted_bundle='changed'$$,
  '42501',null,'authenticated clients cannot replace certificate data');
select throws_ok($$delete from apticket.operating_company_nfse_certificates$$,
  '42501',null,'authenticated clients cannot delete certificate records');

set local role anon;
select throws_ok($$select * from apticket.operating_company_nfse_certificates$$,
  '42501',null,'anonymous clients cannot read certificate data');

reset role;
select * from finish();
rollback;
