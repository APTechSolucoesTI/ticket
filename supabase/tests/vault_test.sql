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
  session_version integer default 0, entry_id uuid default 'db500000-0000-4000-8000-000000000001')
returns void language sql as $$
  select apticket.vault_apply(tenant, actor, action, entry_id, version, payload, ticket, session_version);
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
select throws_ok($$select pg_temp.apply_vault('detail', 1, '{}', actor => 'db200000-0000-4000-8000-000000000003')$$,
  '42501', null, 'viewing detail requires vault view permission');
select throws_ok($$select pg_temp.apply_vault('detail', 1, '{}', 'db600000-0000-4000-8000-000000000002')$$,
  '42501', null, 'detail refuses the ticket of another client');
select throws_ok($$select pg_temp.apply_vault('detail', 1, '{}', session_version => 7)$$,
  '42501', null, 'detail requires the current actor session version');
select throws_ok($$select pg_temp.apply_vault('detail', 1, '{}', actor => 'db200000-0000-4000-8000-000000000002',
  tenant => 'db100000-0000-4000-8000-000000000002')$$, 'P0002', null, 'detail cannot find an entry from another tenant');
select throws_ok($$select pg_temp.apply_vault('detail', 2, '{}')$$, '40001', null, 'detail needs the current entry version');
select throws_ok($$select pg_temp.apply_vault('detail', 1, '{"field":"secret"}')$$, '22023', null, 'detail accepts only an empty payload');

reset role;
insert into apticket.user_permissions (tenant_id, user_id, permission_id, granted)
select 'db100000-0000-4000-8000-000000000001', 'db200000-0000-4000-8000-000000000003', id, true
from apticket.permissions where module = 'cofre_senhas' and action = 'view';
set local role service_role;
select lives_ok($$select pg_temp.apply_vault('detail', 1, '{}', 'db600000-0000-4000-8000-000000000001',
  actor => 'db200000-0000-4000-8000-000000000003')$$, 'vault view alone can record a detail view');
select ok((select changed_fields = '{}'::text[] and attempted_action is null
  and actor_id = 'db200000-0000-4000-8000-000000000003' and ticket_id = 'db600000-0000-4000-8000-000000000001'
  from apticket.vault_audit where action = 'detail' and entry_id = 'db500000-0000-4000-8000-000000000001'),
  'detail audit records the actor and verified ticket without a changed field');
select ok((select version = 1 and updated_at = created_at
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000001'),
  'viewing detail leaves the entry version and modification time unchanged');
reset role;
insert into apticket.user_permissions (tenant_id, user_id, permission_id, granted)
select 'db100000-0000-4000-8000-000000000001', 'db200000-0000-4000-8000-000000000003', id, module = 'cofre_senhas'
from apticket.permissions where (module = 'cofre_senhas' and action = 'reveal')
  or (module = 'equipamentos' and action = 'view');
set local role service_role;
select throws_ok($$select pg_temp.apply_vault('detail', 1, '{}', actor => 'db200000-0000-4000-8000-000000000003')$$,
  '42501', null, 'detail respects an individual denial of equipment view');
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
  if new.action in ('edit','copy','detail') then raise exception 'audit unavailable'; end if;
  return new;
end $$;
create trigger fail_vault_audit before insert on apticket.vault_audit for each row execute function pg_temp.fail_vault_audit();
set local role service_role;
select throws_ok($$select pg_temp.apply_vault('edit', 1, '{"title":"Changed"}')$$, 'P0001', 'audit unavailable', 'failed audit aborts modification');
select throws_ok($$select pg_temp.apply_vault('copy', 1, '{"field":"secret"}')$$, 'P0001', 'audit unavailable', 'failed audit aborts release approval');
select throws_ok($$select pg_temp.apply_vault('detail', 1, '{}')$$, 'P0001', 'audit unavailable', 'failed audit aborts detail approval');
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
  '{"company_id":"db300000-0000-4000-8000-000000000003","title":"Database","category":"database","address":"db-old.example.test","notes_ciphertext":"v1.k2027.CCCCCCCCCCCCCCCC.CCCCCCCCCCCCCCCCCCCCCA.Yw"}', null, 0)$$,
  'the other tenant can store a credential containing only a protected note');
select is((select endpoints from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'),
  '[{"address":"db-old.example.test","port":null}]'::jsonb, 'legacy create stores the address as the first endpoint');
select lives_ok($$select apticket.vault_apply('db100000-0000-4000-8000-000000000002', 'db200000-0000-4000-8000-000000000002',
  'edit', 'db500000-0000-4000-8000-000000000002', 1,
  '{"title":"Database maintenance","tags":["DB","night"],"port":5432,"expires_at":"2027-12-03"}', null, 0)$$,
  'metadata edits preserve protected fields omitted from the payload');
select ok((select version = 2 and title = 'Database maintenance' and tags = array['DB','night'] and port = 5432
  and expires_at = '2027-12-03' and notes_ciphertext = 'v1.k2027.CCCCCCCCCCCCCCCC.CCCCCCCCCCCCCCCCCCCCCA.Yw'
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'), 'partial edits advance version and preserve the encrypted note');
select is((select changed_fields from apticket.vault_audit where action = 'edit' and entry_id = 'db500000-0000-4000-8000-000000000002'),
  array['endpoints','expires_at','port','tags','title'], 'legacy edit audits the endpoint and changed fields by name');
reset role;

create function pg_temp.edit_other_vault(version integer, payload jsonb)
returns void language sql as $$
  select pg_temp.apply_vault('edit', version, payload, actor => 'db200000-0000-4000-8000-000000000002',
    tenant => 'db100000-0000-4000-8000-000000000002', entry_id => 'db500000-0000-4000-8000-000000000002');
$$;
set local role service_role;
select is((select endpoints from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'),
  '[{"address":"db-old.example.test","port":5432}]'::jsonb, 'legacy edit updates the original endpoint rather than appending one');
select lives_ok($$select pg_temp.edit_other_vault(2, '{
  "subcategory":"Réplicas", "address":"ignored.example.test", "port":1,
  "endpoints":[{"label":"Primário","address":"primary-db.example.test"},{"label":"Reserva","address":"backup-db.example.test","port":6543}]
}')$$, 'canonical endpoint edits take precedence over legacy values');
select ok((select address = 'primary-db.example.test' and port is null and subcategory = 'Réplicas'
  and endpoints = '[{"label":"Primário","address":"primary-db.example.test"},{"label":"Reserva","address":"backup-db.example.test","port":6543}]'::jsonb
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'),
  'canonical endpoint edits preserve order, labels and partial pairs and mirror the first pair');
select ok((select search_text ilike '%database maintenance%' and search_text ilike '%Réplicas%'
  and search_text ilike '%reserva%' and search_text ilike '%backup-db.example.test%' and search_text ilike '%6543%'
  and search_text not ilike '%v1.k2027%' and search_text not ilike '%ignored.example.test%'
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'),
  'search includes title, subcategory and all endpoint metadata while excluding protected and ignored input');
select is((select count(*) from apticket.vault_audit where action = 'edit' and entry_id = 'db500000-0000-4000-8000-000000000002'
  and changed_fields = array['address','endpoints','port','subcategory']), 1::bigint, 'canonical edit audits field names without field values');
select lives_ok($$select pg_temp.edit_other_vault(3, '{"address":"new.example.test","port":443}')$$,
  'a legacy edit can still write both first-pair fields');
select is((select endpoints from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'),
  '[{"label":"Primário","address":"new.example.test","port":443},{"label":"Reserva","address":"backup-db.example.test","port":6543}]'::jsonb,
  'legacy edits preserve the first label and every following endpoint');
select lives_ok($$select pg_temp.edit_other_vault(4, '{"address":null,"port":null}')$$, 'clearing the legacy pair removes only the first endpoint');
select ok((select version = 5 and address = 'backup-db.example.test' and port = 6543
  and endpoints = '[{"label":"Reserva","address":"backup-db.example.test","port":6543}]'::jsonb
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'),
  'after clearing the first pair the next endpoint becomes the legacy mirror');
select throws_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":null}')$$, '22023', 'vault_invalid_payload', 'endpoints cannot be null');
select throws_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":[{"address":"host","extra":"forbidden"}]}')$$,
  '22023', 'vault_invalid_payload', 'endpoint objects reject unknown keys');
select throws_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":[{"label":"Sem IP","address":null}]}')$$,
  '22023', 'vault_invalid_payload', 'endpoint objects require an address or port');
select throws_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":[{"address":"\t "},{"port":22}]}')$$,
  '22023', 'vault_invalid_payload', 'blank addresses are invalid');
select throws_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":[{"label":"\n ","port":22}]}')$$,
  '22023', 'vault_invalid_payload', 'blank endpoint labels are invalid');
select throws_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":[{"port":22.5}]}')$$,
  '22023', 'vault_invalid_payload', 'endpoint ports must be integers');
select throws_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":[{"port":65536}]}')$$,
  '22023', 'vault_invalid_payload', 'endpoint ports cannot exceed 65535');
select throws_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":[{"port":"443"}]}')$$,
  '22023', 'vault_invalid_payload', 'endpoint ports must be JSON numbers');
select throws_ok($$select pg_temp.edit_other_vault(5, jsonb_build_object('endpoints',
  (select jsonb_agg(jsonb_build_object('port', port)) from generate_series(1, 21) port)))$$,
  '22023', 'vault_invalid_payload', 'at most twenty endpoints can be stored');
select throws_ok($$select pg_temp.edit_other_vault(5, jsonb_build_object('subcategory', repeat('a', 81)))$$,
  '23514', 'vault_integrity_violation', 'too-long subcategory raises the redacted integrity message');
select lives_ok($$select pg_temp.edit_other_vault(5, '{"endpoints":[],"subcategory":null}')$$,
  'a canonical edit can clear the endpoints and subcategory');
select ok((select address is null and port is null and subcategory is null and endpoints = '[]'::jsonb
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000002'),
  'clearing canonical metadata clears both legacy columns as well');
reset role;

insert into apticket.companies(id, tenant_id, name) values
  ('db300000-0000-4000-8000-000000000004', 'db100000-0000-4000-8000-000000000001', 'Vault multi-link destination');
insert into apticket.equipments(id, tenant_id, company_id, name) values
  ('db400000-0000-4000-8000-000000000004', 'db100000-0000-4000-8000-000000000001', 'db300000-0000-4000-8000-000000000001', 'Access point'),
  ('db400000-0000-4000-8000-000000000005', 'db100000-0000-4000-8000-000000000001', 'db300000-0000-4000-8000-000000000001', 'Switch'),
  ('db400000-0000-4000-8000-000000000006', 'db100000-0000-4000-8000-000000000001', 'db300000-0000-4000-8000-000000000004', 'Destination access point'),
  ('db400000-0000-4000-8000-000000000007', 'db100000-0000-4000-8000-000000000001', 'db300000-0000-4000-8000-000000000004', 'Destination switch');
set local role authenticated;
select throws_ok($$select * from apticket.vault_entry_equipments$$, '42501', null, 'browser cannot read equipment links');
reset role;
set local role service_role;
create function pg_temp.apply_multi_vault(action text, version integer, payload jsonb)
returns void language sql as $$
  select pg_temp.apply_vault(action, version, payload, entry_id => 'db500000-0000-4000-8000-000000000003');
$$;
select lives_ok($$select pg_temp.apply_multi_vault('create', null, '{
  "company_id":"db300000-0000-4000-8000-000000000001", "title":"Rede compartilhada", "category":"network",
  "equipment_id":"db400000-0000-4000-8000-000000000001",
  "equipment_ids":["db400000-0000-4000-8000-000000000004","db400000-0000-4000-8000-000000000001","db400000-0000-4000-8000-000000000005"],
  "secret_ciphertext":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ"
}')$$, 'a credential can link several devices with a separate primary');
select is((select count(*) from apticket.vault_entry_equipments where entry_id = 'db500000-0000-4000-8000-000000000003'),
  3::bigint, 'the primary and the two additional devices are searchable links');
select throws_ok($$select pg_temp.apply_multi_vault('edit', 1, '{
  "equipment_id":"db400000-0000-4000-8000-000000000001",
  "equipment_ids":["db400000-0000-4000-8000-000000000001","db400000-0000-4000-8000-000000000007"]
}')$$, '42501', 'vault_access_denied', 'additional links cannot reach other clients');
select throws_ok($$select pg_temp.apply_multi_vault('edit', 1, '{
  "equipment_id":"db400000-0000-4000-8000-000000000001",
  "equipment_ids":["db400000-0000-4000-8000-000000000001","db400000-0000-4000-8000-000000000003"]
}')$$, '42501', 'vault_access_denied', 'additional links cannot reach other tenants');
select throws_ok($$select pg_temp.apply_multi_vault('edit', 1, '{
  "equipment_id":"db400000-0000-4000-8000-000000000001",
  "equipment_ids":["db400000-0000-4000-8000-000000000004"]
}')$$, '22023', 'vault_invalid_payload', 'the primary must be in the linked set');
select throws_ok($$select pg_temp.apply_multi_vault('edit', 1, '{
  "equipment_id":"db400000-0000-4000-8000-000000000001",
  "equipment_ids":["db400000-0000-4000-8000-000000000001","db400000-0000-4000-8000-000000000001"]
}')$$, '22023', 'vault_invalid_payload', 'duplicate equipment is rejected');
select lives_ok($$select pg_temp.apply_multi_vault('edit', 1, '{"equipment_id":"db400000-0000-4000-8000-000000000004"}')$$,
  'a single-equipment legacy update can promote a secondary');
select lives_ok($$select pg_temp.apply_multi_vault('detach', 2, '{"equipment_id":"db400000-0000-4000-8000-000000000004"}')$$,
  'detaching the primary promotes a remaining link');
select is((select equipment_id from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000003'),
  'db400000-0000-4000-8000-000000000005'::uuid, 'remaining link becomes primary and the legacy mirror is updated');
select ok(exists(select 1 from apticket.vault_audit where entry_id = 'db500000-0000-4000-8000-000000000003'
  and action = 'detach' and equipment_id = 'db400000-0000-4000-8000-000000000004' and 'equipment_ids' = any(changed_fields)),
  'detach audits the removed link and the updated set without storing protected fields');
reset role;
select throws_ok($$delete from apticket.equipments where id = 'db400000-0000-4000-8000-000000000005'$$,
  '23503', null, 'equipment still linked to a credential cannot be deleted');
set local role service_role;
select lives_ok($$select pg_temp.apply_multi_vault('transfer', 3, '{
  "company_id":"db300000-0000-4000-8000-000000000004",
  "equipment_id":"db400000-0000-4000-8000-000000000006",
  "equipment_ids":["db400000-0000-4000-8000-000000000007","db400000-0000-4000-8000-000000000006"],
  "login_ciphertext":null,"secret_ciphertext":"v1.k2026.BBBBBBBBBBBBBBBB.BBBBBBBBBBBBBBBBBBBBBA.Yg","notes_ciphertext":null
}')$$, 'transfer replaces the origin links with equipment from the destination company');
select is((select array_agg(equipment_id order by equipment_id) from apticket.vault_entry_equipments
  where entry_id = 'db500000-0000-4000-8000-000000000003'),
  array['db400000-0000-4000-8000-000000000006','db400000-0000-4000-8000-000000000007']::uuid[],
  'transfer removes all origin equipment and preserves only destination links');
select lives_ok($$select pg_temp.apply_multi_vault('detach', 4, '{"equipment_id":"db400000-0000-4000-8000-000000000007"}')$$,
  'a secondary can be detached independently');
select is((select equipment_id from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000003'),
  'db400000-0000-4000-8000-000000000006'::uuid, 'detaching a secondary preserves the primary');
select lives_ok($$select pg_temp.apply_multi_vault('delete', 5, '{}')$$, 'credential deletion succeeds with equipment links');
select is((select count(*) from apticket.vault_entry_equipments where entry_id = 'db500000-0000-4000-8000-000000000003'),
  0::bigint, 'credential deletion clears all its links');
reset role;

set local role service_role;
create function pg_temp.apply_typed_vault(action text, version integer, payload jsonb)
returns void language sql as $$
  select pg_temp.apply_vault(action, version, payload, entry_id => 'db500000-0000-4000-8000-000000000004');
$$;
select lives_ok($$select pg_temp.apply_typed_vault('create', null, '{
  "company_id":"db300000-0000-4000-8000-000000000001", "title":"Rede local", "category":"network",
  "credential_type":"wifi", "purpose":"Visitantes", "attributes":{"ssid":"Visitantes-5G"},
  "expires_at":"2031-01-01",
  "custom_fields":[
    {"id":"db600000-0000-4000-8000-000000000001","label":"Senha Wi-Fi","kind":"password","expires_at":"2030-01-10"},
    {"id":"db600000-0000-4000-8000-000000000002","label":"Nota de configuração","kind":"multiline","expires_at":"2029-01-01"}
  ],
  "custom_ciphertexts":{"db600000-0000-4000-8000-000000000001":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ"}
}')$$, 'typed credential accepts a custom envelope without a legacy password');
select ok((select credential_type = 'wifi' and inventory_search_text like '%Visitantes-5G%'
  and effective_expires_at = '2030-01-10' and custom_fields->0->>'rotated_at' is not null
  and custom_fields->1->'has_value' = 'false'
  from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000004'),
  'inventory finds metadata and uses the earliest expiry of populated fields');
select throws_ok($$select pg_temp.apply_typed_vault('reveal', 1, '{"field":"custom:db600000-0000-4000-8000-000000000002"}')$$,
  'P0002', 'vault_not_found', 'empty protected fields are unavailable for disclosure');
select lives_ok($$select pg_temp.apply_typed_vault('copy', 1, '{"field":"custom:db600000-0000-4000-8000-000000000001"}')$$,
  'requesting a copy audits the specific protected field');
select is((select protected_field_events from apticket.vault_audit
  where entry_id = 'db500000-0000-4000-8000-000000000004' and action = 'copy'),
  '[{"id":"db600000-0000-4000-8000-000000000001","label":"Senha Wi-Fi","action":"copy"}]'::jsonb,
  'audit records field identity and a label snapshot without including the value');
select throws_ok($$select pg_temp.apply_typed_vault('edit', 1, '{"custom_fields":[],"custom_ciphertexts":{}}')$$,
  '23514', 'vault_integrity_violation', 'the last protected value cannot be removed');
select throws_ok($$select pg_temp.apply_typed_vault('edit', 1, '{"custom_fields":[
  {"id":"db600000-0000-4000-8000-000000000001","label":"Senha Wi-Fi","kind":"password","value":"plaintext"}
]}')$$, '22023', 'vault_invalid_custom_fields', 'the RPC rejects plaintext keys in public field metadata');
select lives_ok($$select pg_temp.apply_typed_vault('edit', 1, '{
  "custom_fields":[{"id":"db600000-0000-4000-8000-000000000001","label":"Senha de visitantes","kind":"password","expires_at":"2032-01-01"}],
  "custom_ciphertexts":{"db600000-0000-4000-8000-000000000001":"v1.k2026.BBBBBBBBBBBBBBBB.BBBBBBBBBBBBBBBBBBBBBA.Yg"}
}')$$, 'replacement can rotate a field and change its expiry independently');
select ok(exists(select 1 from apticket.vault_audit where entry_id = 'db500000-0000-4000-8000-000000000004'
  and action = 'edit' and protected_field_events @> '[{"label":"Senha de visitantes","action":"rotated"}]'),
  'rotation history names the field whose value was replaced');
create temporary table typed_rotation_snapshot as
  select custom_fields from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000004';
select lives_ok($$select apticket.vault_apply(
  'db100000-0000-4000-8000-000000000001', null, 'rotate', 'db500000-0000-4000-8000-000000000004', 2,
  '{"custom_ciphertexts":{"db600000-0000-4000-8000-000000000001":"v1.k2027.CCCCCCCCCCCCCCCC.CCCCCCCCCCCCCCCCCCCCCA.Yw"}}', null, null
)$$, 'system key rotation can reencrypt each custom value');
select lives_ok($$select pg_temp.apply_typed_vault('transfer', 3, '{
  "company_id":"db300000-0000-4000-8000-000000000004","equipment_id":"db400000-0000-4000-8000-000000000006",
  "login_ciphertext":null,"secret_ciphertext":null,"notes_ciphertext":null,
  "custom_ciphertexts":{"db600000-0000-4000-8000-000000000001":"v1.k2027.DDDDDDDDDDDDDDDD.DDDDDDDDDDDDDDDDDDDDDA.ZA"}
}')$$, 'transfer replaces the custom envelope and can link a destination device');
select is((select equipment_id from apticket.vault_entry_equipments
  where entry_id = 'db500000-0000-4000-8000-000000000004'),
  'db400000-0000-4000-8000-000000000006'::uuid,
  'a typed credential retains the destination link for the cross-tenant matrix');
select is((select custom_fields from apticket.vault_entries where id = 'db500000-0000-4000-8000-000000000004'),
  (select custom_fields from typed_rotation_snapshot),
  'system key rotation and transfer preserve field metadata including the last value rotation');
select lives_ok($$select pg_temp.apply_typed_vault('edit', 4, '{"credential_type":"access_point_admin"}')$$,
  'access-point administration is accepted as a credential type');
select lives_ok($$select pg_temp.apply_typed_vault('edit', 5, '{"credential_type":"printer_admin"}')$$,
  'printer administration is accepted as a credential type');
select lives_ok($$select pg_temp.apply_typed_vault('edit', 6, '{"credential_type":"managed_switch_admin"}')$$,
  'managed-switch administration is accepted as a credential type');
select lives_ok($$select pg_temp.apply_typed_vault('edit', 7, '{"attachments":{"add":[{
  "id":"db610000-0000-4000-8000-000000000001","filename":"rede.txt","description":"Configuração",
  "size_bytes":1,"ciphertext":"v1.k2026.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.YQ"
}],"update":[],"remove":[]}}')$$, 'credential edit adds an encrypted attachment atomically');
select lives_ok($$select pg_temp.apply_typed_vault('edit', 8, '{"attachments":{"add":[],"update":[{
  "id":"db610000-0000-4000-8000-000000000001","description":"Arquivo de configuração"
}],"remove":[]}}')$$, 'description can be changed without replacing the file');
select is((select description from apticket.vault_entry_attachments
  where id = 'db610000-0000-4000-8000-000000000001'), 'Arquivo de configuração', 'description is saved');
select throws_ok($$select pg_temp.apply_typed_vault('edit', 9, '{"title":"Alteração inválida","attachments":{
  "add":[],"update":[],"remove":["db610000-0000-4000-8000-000000000002"]
}}')$$, '22023', 'vault_invalid_attachments', 'unknown attachment rejects the entire edit');
select lives_ok($$select pg_temp.apply_typed_vault('reveal', 9, '{"attachment_id":"db610000-0000-4000-8000-000000000001"}')$$,
  'download validates the current credential version and attachment scope');
select ok(exists(select 1 from apticket.vault_audit where action = 'reveal'
  and changed_fields = array['attachments'] and protected_field_events @> '[{"label":"Arquivo anexado","action":"reveal"}]'),
  'download audit contains a fixed label and no filename or contents');
select lives_ok($$select apticket.vault_apply(
  'db100000-0000-4000-8000-000000000001', null, 'rotate', 'db500000-0000-4000-8000-000000000004', 9,
  '{"attachment_ciphertexts":{"db610000-0000-4000-8000-000000000001":"v1.k2027.BBBBBBBBBBBBBBBB.BBBBBBBBBBBBBBBBBBBBBA.Yg"}}',
  null, null)$$, 'key rotation can replace only the file ciphertext');
select lives_ok($$select pg_temp.apply_typed_vault('edit', 10, '{"attachments":{"add":[{
  "id":"db610000-0000-4000-8000-000000000002","filename":"extra.txt","description":"Anexo adicional",
  "size_bytes":1,"ciphertext":"v1.k2027.BBBBBBBBBBBBBBBB.BBBBBBBBBBBBBBBBBBBBBA.Yg"
}],"update":[],"remove":[]}}')$$, 'the same credential holds multiple attachments');
select lives_ok($$select pg_temp.apply_typed_vault('edit', 11, '{"attachments":{
  "add":[],"update":[],"remove":["db610000-0000-4000-8000-000000000002"]
}}')$$, 'a saved attachment can be removed independently');
select is((select count(*) from apticket.vault_entry_attachments
  where entry_id = 'db500000-0000-4000-8000-000000000004'),
  1::bigint, 'removal preserves other attachments');
reset role;
set local role authenticated;
select throws_ok($$select * from apticket.vault_entry_attachments$$, '42501', null,
  'authenticated clients cannot query attachment metadata or contents directly');
reset role;

select * from finish();
rollback;
