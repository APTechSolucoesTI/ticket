begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public, apticket, pg_catalog;
select no_plan();

select has_table('apticket', 'vault_entries', 'vault stores credentials in its own table');
select has_table('apticket', 'vault_audit', 'vault retains a separate audit trail');

insert into apticket.tenants(id, name, slug) values
  ('db100000-0000-4000-8000-000000000001', 'Vault tenant A', 'vault-fixture-a'),
  ('db100000-0000-4000-8000-000000000002', 'Vault tenant B', 'vault-fixture-b');
insert into apticket.profiles(id, tenant_id, name, email, is_active) values
  ('db200000-0000-4000-8000-000000000001', 'db100000-0000-4000-8000-000000000001', 'Admin A', 'vault-fixture-admin-a@example.test', true),
  ('db200000-0000-4000-8000-000000000002', 'db100000-0000-4000-8000-000000000002', 'Admin B', 'vault-fixture-admin-b@example.test', true),
  ('db200000-0000-4000-8000-000000000003', 'db100000-0000-4000-8000-000000000001', 'Agente', 'vault-fixture-agent@example.test', true),
  ('db200000-0000-4000-8000-000000000004', 'db100000-0000-4000-8000-000000000001', 'Inactive', 'vault-fixture-inactive@example.test', false);
insert into apticket.user_roles(user_id, tenant_id, role_id)
select p.id, p.tenant_id, r.id from apticket.profiles p join apticket.roles r on r.tenant_id = p.tenant_id
  and r.name = case when p.id = 'db200000-0000-4000-8000-000000000003' then 'Agente' else 'Admin' end
where p.id::text like 'db200000-%';
insert into apticket.companies(id, tenant_id, name) values
  ('db300000-0000-4000-8000-000000000001', 'db100000-0000-4000-8000-000000000001', 'Vault client A'),
  ('db300000-0000-4000-8000-000000000002', 'db100000-0000-4000-8000-000000000001', 'Vault client B'),
  ('db300000-0000-4000-8000-000000000003', 'db100000-0000-4000-8000-000000000002', 'Vault other tenant');
insert into apticket.equipments(id, tenant_id, company_id, name) values
  ('db400000-0000-4000-8000-000000000001', 'db100000-0000-4000-8000-000000000001', 'db300000-0000-4000-8000-000000000001', 'Vault equipment A'),
  ('db400000-0000-4000-8000-000000000002', 'db100000-0000-4000-8000-000000000001', 'db300000-0000-4000-8000-000000000002', 'Vault equipment B'),
  ('db400000-0000-4000-8000-000000000003', 'db100000-0000-4000-8000-000000000002', 'db300000-0000-4000-8000-000000000003', 'Vault other tenant equipment');
insert into apticket.tickets(id, tenant_id, company_id, subject) values
  ('db600000-0000-4000-8000-000000000001', 'db100000-0000-4000-8000-000000000001', 'db300000-0000-4000-8000-000000000001', 'Vault ticket A'),
  ('db600000-0000-4000-8000-000000000002', 'db100000-0000-4000-8000-000000000001', 'db300000-0000-4000-8000-000000000002', 'Vault ticket B');

select is((select count(*) from apticket.permissions where module = 'cofre_senhas'), 6::bigint, 'vault has six permissions');
set local role service_role;
select is((select count(*) from apticket.get_effective_permissions('db200000-0000-4000-8000-000000000001')
  where module = 'cofre_senhas' and effective), 6::bigint, 'new system admin can use every vault permission');
reset role;
select is((select count(*) from apticket.role_permissions rp join apticket.roles r on r.id = rp.role_id
  join apticket.permissions p on p.id = rp.permission_id where p.module = 'cofre_senhas' and not r.is_system),
  0::bigint, 'new non-admin roles never receive vault access from the seed');
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('apticket.vault_entries'::regclass, 'apticket.vault_audit'::regclass)),
  'both vault tables use RLS');

set local role authenticated;
select throws_ok($$select title, secret_ciphertext from apticket.vault_entries$$, '42501', null, 'browser cannot read metadata or ciphertext');
select throws_ok($$select * from apticket.vault_audit$$, '42501', null, 'browser cannot query audit rows');
select throws_ok($$select apticket.vault_apply(null,null,'create',null,null,'{}',null,null)$$, '42501', null, 'browser cannot execute the vault RPC');
reset role;
set local role anon;
select throws_ok($$select * from apticket.vault_entries$$, '42501', null, 'anonymous callers cannot read vault entries');
reset role;

create function pg_temp.apply_vault(action text, version integer, payload jsonb, ticket uuid default null,
  actor uuid default 'db200000-0000-4000-8000-000000000001', tenant uuid default 'db100000-0000-4000-8000-000000000001',
  session_version integer default 0)
returns void language sql as $$
  select apticket.vault_apply(tenant, actor, action, 'db500000-0000-4000-8000-000000000001', version, payload, ticket, session_version);
$$;

set local role service_role;
select throws_ok($$select pg_temp.apply_vault('create', null, '{}', actor => 'db200000-0000-4000-8000-000000000003')$$,
  '42501', null, 'service cannot act for an agent without vault permissions');
select throws_ok($$select pg_temp.apply_vault('create', null, '{}', actor => 'db200000-0000-4000-8000-000000000004')$$,
  '42501', null, 'inactive admin cannot use the vault through the service');
select throws_ok($$select pg_temp.apply_vault('create', null, '{}', actor => 'db200000-0000-4000-8000-000000000002')$$,
  '42501', null, 'an admin from another tenant cannot use this tenant vault');
select throws_ok($$select pg_temp.apply_vault('create', null, '{"company_id":"db300000-0000-4000-8000-000000000003","title":"Firewall","category":"network","secret_ciphertext":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ"}')$$,
  '42501', null, 'client in another tenant cannot be used when creating an entry');
select throws_ok($$select pg_temp.apply_vault('create', null, '{"company_id":"db300000-0000-4000-8000-000000000001","equipment_id":"db400000-0000-4000-8000-000000000002","title":"Firewall","category":"network","secret_ciphertext":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ"}')$$,
  '42501', null, 'equipment in another client cannot be used when creating an entry');
select throws_ok($$select pg_temp.apply_vault('create', null, '{"company_id":"db300000-0000-4000-8000-000000000001","equipment_id":"db400000-0000-4000-8000-000000000003","title":"Firewall","category":"network","secret_ciphertext":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ"}')$$,
  '42501', null, 'equipment in another tenant cannot be used when creating an entry');
select throws_ok($$select pg_temp.apply_vault('create', null, '{"company_id":"db300000-0000-4000-8000-000000000001","title":"Firewall","category":"network","secret_ciphertext":"plaintext-fixture"}')$$,
  '23514', 'vault_integrity_violation', 'credential columns reject plaintext with a generic integrity error');
select lives_ok($$select pg_temp.apply_vault('create', null, '{"company_id":"db300000-0000-4000-8000-000000000001","equipment_id":"db400000-0000-4000-8000-000000000001","title":"Firewall","category":"network","secret_ciphertext":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ"}', 'db600000-0000-4000-8000-000000000001')$$,
  'service atomically creates an entry with its verified ticket context');
select ok((select has_secret and not has_login and not has_notes and secret_ciphertext = 'v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ'
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000001'), 'presence indicators describe stored ciphertext');
select is((select ticket_id from apticket.vault_audit where action = 'create' and entry_id = 'db500000-0000-4000-8000-000000000001'),
  'db600000-0000-4000-8000-000000000001'::uuid, 'creation audit keeps the verified ticket');
select lives_ok($$select pg_temp.apply_vault('create', null, '{"company_id":"db300000-0000-4000-8000-000000000001","equipment_id":"db400000-0000-4000-8000-000000000001","title":"Firewall","category":"network","secret_ciphertext":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ"}', 'db600000-0000-4000-8000-000000000001')$$,
  'retry of an acknowledged database creation is idempotent');
select is((select count(*) from apticket.vault_audit where action = 'create' and entry_id = 'db500000-0000-4000-8000-000000000001'),
  1::bigint, 'repeating a creation does not append a second event');
select throws_ok($$select pg_temp.apply_vault('edit', 1, '{"secret_ciphertext":null}')$$, '23514', null, 'cannot remove the last secret or note');
select throws_ok($$select pg_temp.apply_vault('edit', 1, '{"equipment_id":null}')$$, '22023', null, 'removing a link requires the audited detach operation');
select throws_ok($$select pg_temp.apply_vault('reveal', 1, '{"field":"secret"}', 'db600000-0000-4000-8000-000000000002')$$,
  '42501', null, 'ticket context cannot belong to another client');
select throws_ok($$select pg_temp.apply_vault('reveal', 1, '{"field":"secret"}', session_version => 7)$$,
  '42501', null, 'a mismatched session version cannot authorize a disclosure');
select throws_ok($$select pg_temp.apply_vault('copy', 1, '{"field":"notes"}')$$,
  'P0002', null, 'a protected field must exist to be copied');
select lives_ok($$select pg_temp.apply_vault('reveal', 1, '{"field":"secret"}')$$, 'reveal records an audit event for the current version');
select is((select changed_fields from apticket.vault_audit where action = 'reveal' and entry_id = 'db500000-0000-4000-8000-000000000001'),
  array['secret'], 'reveal event contains the field name without its value');

reset role;
insert into apticket.user_permissions (tenant_id, user_id, permission_id, granted)
select 'db100000-0000-4000-8000-000000000001', 'db200000-0000-4000-8000-000000000003', id, module = 'cofre_senhas'
from apticket.permissions where (module = 'cofre_senhas' and action in ('view','reveal'))
  or (module = 'equipamentos' and action = 'view');
set local role service_role;
select throws_ok($$select pg_temp.apply_vault('reveal', 1, '{"field":"secret"}', actor => 'db200000-0000-4000-8000-000000000003')$$,
  '42501', null, 'individual equipment denial applies to an otherwise authorized reveal');
select throws_ok($$select pg_temp.apply_vault('edit', 1, '{"title":"Cross tenant"}', actor => 'db200000-0000-4000-8000-000000000002', tenant => 'db100000-0000-4000-8000-000000000002')$$,
  'P0002', null, 'entry lookup discloses no cross-tenant credential or audit data');
reset role;
select throws_ok($$delete from apticket.companies where id = 'db300000-0000-4000-8000-000000000001'$$,
  '23503', null, 'a vault entry prevents deleting its client');
select throws_ok($$delete from apticket.equipments where id = 'db400000-0000-4000-8000-000000000001'$$,
  '23503', null, 'a vault entry prevents deleting its linked equipment');
select throws_ok($$update apticket.equipments set company_id='db300000-0000-4000-8000-000000000002' where id='db400000-0000-4000-8000-000000000001'$$,
  '23503', null, 'a vault entry prevents reassigning its linked equipment');

create function pg_temp.fail_vault_audit() returns trigger language plpgsql as $$
begin
  if new.action in ('edit','copy') then raise exception 'audit unavailable'; end if;
  return new;
end $$;
create trigger fail_vault_audit before insert on apticket.vault_audit for each row execute function pg_temp.fail_vault_audit();
set local role service_role;
select throws_ok($$select pg_temp.apply_vault('edit', 1, '{"title":"Changed"}')$$, 'P0001', 'audit unavailable', 'failed audit aborts modification');
select throws_ok($$select pg_temp.apply_vault('copy', 1, '{"field":"secret"}')$$, 'P0001', 'audit unavailable', 'failed audit aborts release approval');
select ok((select version = 1 and title = 'Firewall' from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000001'),
  'entry title and version survive failed audit');
reset role;
drop trigger fail_vault_audit on apticket.vault_audit;

set local role service_role;
select lives_ok($$select pg_temp.apply_vault('detach', 1, '{}')$$, 'explicit detach preserves the credential');
select throws_ok($$select pg_temp.apply_vault('reveal', 1, '{"field":"secret"}')$$, '40001', null, 'outdated release cannot be approved');
select throws_ok($$select pg_temp.apply_vault('transfer', 2, '{"company_id":"db300000-0000-4000-8000-000000000002","equipment_id":null}')$$,
  '22023', null, 'transfer must provide replacements for every ciphertext field');
select lives_ok($$select pg_temp.apply_vault('transfer', 2, '{"company_id":"db300000-0000-4000-8000-000000000002","equipment_id":"db400000-0000-4000-8000-000000000002","login_ciphertext":null,"secret_ciphertext":"v1.k2026.BBBBBBBBBBBBBBBB.BBBBBBBBBBBBBBBBBBBBBA.Yg","notes_ciphertext":null}', 'db600000-0000-4000-8000-000000000001')$$,
  'transfer validates and audits the origin ticket while changing the client and envelope');
select ok((select company_id = 'db300000-0000-4000-8000-000000000001' and destination_company_id = 'db300000-0000-4000-8000-000000000002'
  from apticket.vault_audit where action = 'transfer' and entry_id = 'db500000-0000-4000-8000-000000000001'), 'transfer audit preserves both client identities');
select throws_ok($$select pg_temp.apply_vault('transfer', 2, '{"company_id":"db300000-0000-4000-8000-000000000002","equipment_id":null,"login_ciphertext":null,"secret_ciphertext":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ","notes_ciphertext":null}')$$,
  '40001', null, 'a competing transfer reports its stale version even when the destination is now the current client');
select throws_ok($$select pg_temp.apply_vault('rotate', 3, '{"title":"Unexpected metadata"}', actor => null)$$,
  '22023', null, 'rotation cannot change metadata');
select throws_ok($$select pg_temp.apply_vault('rotate', 3, '{"secret_ciphertext":null}', actor => null)$$,
  '22023', null, 'rotation cannot remove a protected field');
select throws_ok($$select pg_temp.apply_vault('rotate', 3, '{}', actor => null)$$,
  '22023', null, 'rotation needs a changed ciphertext');
select lives_ok($$select pg_temp.apply_vault('rotate', 3, '{"secret_ciphertext":"v1.k2027.CCCCCCCCCCCCCCCC.CCCCCCCCCCCCCCCCCCCCCA.Yw"}', actor => null)$$,
  'trusted service can atomically recipher a field');
select lives_ok($$select pg_temp.apply_vault('copy', 4, '{"field":"secret"}')$$, 'copy independently records a release audit');
select throws_ok($$insert into apticket.vault_audit(tenant_id, actor_id, action, attempted_action) values ('db100000-0000-4000-8000-000000000001', 'db200000-0000-4000-8000-000000000001','reveal',null)$$,
  '42501', null, 'direct audit insertion cannot impersonate an audited success');
select throws_ok($$insert into apticket.vault_audit(tenant_id, actor_id, entry_id, attempted_action) values ('db100000-0000-4000-8000-000000000002', 'db200000-0000-4000-8000-000000000002','db500000-0000-4000-8000-000000000001','reveal')$$,
  '42501', null, 'direct denial cannot attach a cross-tenant entry ID');
select lives_ok($$insert into apticket.vault_audit(tenant_id, actor_id, attempted_action) values ('db100000-0000-4000-8000-000000000001', 'db200000-0000-4000-8000-000000000003','reveal')$$,
  'a minimal denial preserves the authenticated actor and attempted action');
select throws_ok($$update apticket.vault_audit set action = 'edit'$$, '42501', null, 'audit rows cannot be changed by the service');
select throws_ok($$delete from apticket.vault_audit$$, '42501', null, 'audit rows cannot be deleted by the service');
select throws_ok($$truncate apticket.vault_audit$$, '42501', null, 'the application cannot truncate the audit trail');
select throws_ok($$update apticket.vault_entries set title = 'bypass'$$, '42501', null, 'the service cannot bypass the atomic mutation RPC');
select lives_ok($$select pg_temp.apply_vault('delete', 4, '{}')$$, 'deletion removes the credential and retains its audit');
select is((select count(*) from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000001'), 0::bigint, 'deleted credential is no longer stored');
reset role;
delete from apticket.equipments where id = 'db400000-0000-4000-8000-000000000002';
delete from apticket.companies where id = 'db300000-0000-4000-8000-000000000002';
select is((select company_id from apticket.vault_audit where action = 'delete' and entry_id = 'db500000-0000-4000-8000-000000000001'),
  'db300000-0000-4000-8000-000000000002'::uuid, 'audit still identifies the deleted entry and client');

-- Preserve a synthetic row for the shared cross-tenant CRUD matrix.
set local role service_role;
select lives_ok($$select apticket.vault_apply('db100000-0000-4000-8000-000000000002', 'db200000-0000-4000-8000-000000000002',
  'create', 'db500000-0000-4000-8000-000000000002', null,
  '{"company_id":"db300000-0000-4000-8000-000000000003","title":"Database","category":"database","notes_ciphertext":"v1.k2027.CCCCCCCCCCCCCCCC.CCCCCCCCCCCCCCCCCCCCCA.Yw"}', null, 0)$$,
  'the other tenant can store a credential containing only a protected note');
select lives_ok($$select apticket.vault_apply('db100000-0000-4000-8000-000000000002', 'db200000-0000-4000-8000-000000000002',
  'edit', 'db500000-0000-4000-8000-000000000002', 1,
  '{"title":"Database maintenance","tags":["DB","night"],"port":5432,"expires_at":"2027-12-03"}', null, 0)$$,
  'metadata edits preserve protected fields omitted from the payload');
select ok((select version = 2 and title = 'Database maintenance' and tags = array['DB','night'] and port = 5432
  and expires_at = '2027-12-03' and notes_ciphertext = 'v1.k2027.CCCCCCCCCCCCCCCC.CCCCCCCCCCCCCCCCCCCCCA.Yw'
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'), 'partial edits advance version and preserve the encrypted note');
select is((select changed_fields from apticket.vault_audit where action = 'edit' and entry_id = 'db500000-0000-4000-8000-000000000002'),
  array['expires_at','port','tags','title'], 'edit audit contains the names of modified metadata');
reset role;

select * from finish();
rollback;
