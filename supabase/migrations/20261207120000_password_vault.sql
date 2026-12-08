begin;
set local lock_timeout = '5s';

-- Existing company scope key is (id, tenant_id). The equipment key prevents
-- reassignment or deletion while a credential still refers to that equipment.
alter table apticket.equipments add constraint equipments_vault_scope_key unique (id, tenant_id, company_id);

create function apticket_security_private.vault_valid_envelope(_value text)
returns boolean language sql immutable strict set search_path = pg_catalog as $$
  select octet_length(_value) <= 54000
    and _value ~ '^v1\.[A-Za-z0-9_-]{1,48}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$';
$$;
create function apticket_security_private.vault_valid_tags(_tags text[])
returns boolean language sql immutable strict set search_path = pg_catalog as $$
  select coalesce(array_ndims(_tags), 1) = 1 and cardinality(_tags) <= 20
    and not exists (
      select 1 from unnest(_tags) tag where tag is null or length(tag) not between 1 and 40 or tag !~ '[^[:space:]]'
    );
$$;
alter function apticket_security_private.vault_valid_envelope(text) owner to postgres;
alter function apticket_security_private.vault_valid_tags(text[]) owner to postgres;
revoke all on function apticket_security_private.vault_valid_envelope(text),
  apticket_security_private.vault_valid_tags(text[]) from public, anon, authenticated, service_role;

create table apticket.vault_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  company_id uuid not null,
  equipment_id uuid,
  title text not null check (length(title) between 1 and 160 and title ~ '[^[:space:]]'),
  category text not null check (category in ('email','site','application','server','network','database','api','other')),
  address text check (length(address) between 1 and 512 and address ~ '[^[:space:]]'),
  port integer check (port between 1 and 65535),
  tags text[] not null default '{}' check (apticket_security_private.vault_valid_tags(tags)),
  expires_at date check (expires_at between date '0001-01-01' and date '9999-12-31'),
  login_ciphertext text check (apticket_security_private.vault_valid_envelope(login_ciphertext)),
  secret_ciphertext text check (apticket_security_private.vault_valid_envelope(secret_ciphertext)),
  notes_ciphertext text check (apticket_security_private.vault_valid_envelope(notes_ciphertext)),
  has_login boolean not null generated always as (login_ciphertext is not null) stored,
  has_secret boolean not null generated always as (secret_ciphertext is not null) stored,
  has_notes boolean not null generated always as (notes_ciphertext is not null) stored,
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  constraint vault_entries_protected_content_check check (secret_ciphertext is not null or notes_ciphertext is not null),
  constraint vault_entries_company_fk foreign key (company_id, tenant_id)
    references apticket.companies(id, tenant_id) on update restrict on delete restrict,
  constraint vault_entries_equipment_fk foreign key (equipment_id, tenant_id, company_id)
    references apticket.equipments(id, tenant_id, company_id) on update restrict on delete restrict
);

-- IDs are historical. Domain deletions must leave prior audit events intact.
create table apticket.vault_audit (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  actor_id uuid,
  entry_id uuid,
  company_id uuid,
  destination_company_id uuid,
  equipment_id uuid,
  ticket_id uuid,
  action text not null default 'denied'
    check (action in ('create','edit','detach','transfer','delete','reveal','copy','rotate','denied')),
  attempted_action text check (attempted_action in ('list','detail','options','audit','create','edit','detach','transfer','delete','reveal','copy')),
  changed_fields text[] not null default '{}'
    check (array_position(changed_fields, null) is null and changed_fields <@
      array['company_id','equipment_id','title','category','address','port','tags','expires_at','login','secret','notes']),
  created_at timestamptz not null default now(),
  check (actor_id is not null or action = 'rotate'),
  check ((action = 'denied') = (attempted_action is not null)),
  check (case when action = 'denied' then cardinality(changed_fields) = 0 else entry_id is not null and company_id is not null end)
);

create index vault_entries_company_idx on apticket.vault_entries (tenant_id, company_id, updated_at desc, id);
create index vault_entries_equipment_idx on apticket.vault_entries (tenant_id, equipment_id, company_id) where equipment_id is not null;
create index vault_entries_updated_idx on apticket.vault_entries (tenant_id, updated_at desc, id);
create index vault_audit_newest_idx on apticket.vault_audit (tenant_id, created_at desc, id);
create index vault_audit_company_idx on apticket.vault_audit (tenant_id, company_id, created_at desc, id) where company_id is not null;
create index vault_audit_destination_idx on apticket.vault_audit (tenant_id, destination_company_id, created_at desc, id) where destination_company_id is not null;
create index vault_audit_entry_idx on apticket.vault_audit (tenant_id, entry_id, created_at desc, id) where entry_id is not null;

alter table apticket.vault_entries owner to postgres;
alter table apticket.vault_audit owner to postgres;
alter table apticket.vault_entries enable row level security;
alter table apticket.vault_audit enable row level security;
revoke all on apticket.vault_entries, apticket.vault_audit from public, anon, authenticated, service_role;
grant select on apticket.vault_entries, apticket.vault_audit to service_role;
grant insert (tenant_id, actor_id, entry_id, company_id, destination_company_id, equipment_id, ticket_id, attempted_action)
  on apticket.vault_audit to service_role;
create policy vault_entries_server_read on apticket.vault_entries for select to service_role using (true);
create policy vault_audit_server_read on apticket.vault_audit for select to service_role using (true);
create policy vault_audit_server_deny on apticket.vault_audit for insert to service_role with check (action = 'denied');
create policy apticket_session_required on apticket.vault_entries as restrictive for all to authenticated
  using ((select apticket_auth_private.session_is_current()))
  with check ((select apticket_auth_private.session_is_current()));
create policy apticket_session_required on apticket.vault_audit as restrictive for all to authenticated
  using ((select apticket_auth_private.session_is_current()))
  with check ((select apticket_auth_private.session_is_current()));

-- The service can append a minimal denial for an active actor. Optional IDs
-- must still belong to resources the actor can see when the denial is written.
create function apticket_security_private.vault_validate_denial()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_entry apticket.vault_entries%rowtype;
begin
  if new.action <> 'denied' then return new; end if;

  perform 1 from apticket.profiles p
    where p.id = new.actor_id and p.tenant_id = new.tenant_id and p.is_active for share;
  if not found then raise insufficient_privilege using message = 'vault_access_denied'; end if;

  if new.company_id is not null or new.destination_company_id is not null then
    if not apticket.has_permission(new.actor_id, 'clientes', 'view')
       or exists (
         select 1 from unnest(array[new.company_id, new.destination_company_id]) as requested(id)
         where requested.id is not null and not exists (
           select 1 from apticket.companies c where c.id = requested.id and c.tenant_id = new.tenant_id
         )
       ) then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
  end if;

  if new.entry_id is not null then
    select e.* into v_entry from apticket.vault_entries e where e.id = new.entry_id and e.tenant_id = new.tenant_id for share;
    if not found or not apticket.has_permission(new.actor_id, 'cofre_senhas', 'view')
       or not apticket.has_permission(new.actor_id, 'clientes', 'view')
       or (new.company_id is not null and new.company_id <> v_entry.company_id)
       or (v_entry.equipment_id is not null and not apticket.has_permission(new.actor_id, 'equipamentos', 'view')) then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
  end if;

  if new.equipment_id is not null then
    if not apticket.has_permission(new.actor_id, 'equipamentos', 'view') or not exists (
      select 1 from apticket.equipments e where e.id = new.equipment_id and e.tenant_id = new.tenant_id
        and e.company_id in (new.company_id, new.destination_company_id, v_entry.company_id)
    ) then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
  end if;

  if new.ticket_id is not null then
    if not apticket.has_permission(new.actor_id, 'tickets', 'view') then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
    perform 1 from apticket.tickets t where t.id = new.ticket_id and t.tenant_id = new.tenant_id
      and t.company_id = coalesce(v_entry.company_id, new.company_id) for share;
    if not found then raise insufficient_privilege using message = 'vault_access_denied'; end if;
  end if;

  return new;
end $$;
alter function apticket_security_private.vault_validate_denial() owner to postgres;
revoke all on function apticket_security_private.vault_validate_denial() from public, anon, authenticated, service_role;
create trigger vault_validate_denial before insert on apticket.vault_audit
  for each row execute function apticket_security_private.vault_validate_denial();

create function apticket.vault_apply(
  _tenant_id uuid, _actor_id uuid, _action text, _entry_id uuid,
  _expected_version integer, _payload jsonb, _ticket_id uuid, _session_version integer
)
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_old apticket.vault_entries%rowtype;
  v_next apticket.vault_entries%rowtype;
  v_company_id uuid;
  v_equipment_id uuid;
  v_destination_id uuid;
  v_permission text;
  v_field text;
  v_changed text[] := '{}';
  v_previous_fields jsonb;
  v_new_fields jsonb;
  v_cipher_fields constant text[] := array['login_ciphertext','secret_ciphertext','notes_ciphertext'];
  v_edit_fields constant text[] := array['equipment_id','title','category','address','port','tags','expires_at'] || v_cipher_fields;
  v_transfer_fields constant text[] := array['company_id','equipment_id'] || v_cipher_fields;
  v_allowed text[];
begin
  if _tenant_id is null or _entry_id is null or _action is null
     or _action not in ('create','edit','detach','transfer','delete','reveal','copy','rotate')
     or jsonb_typeof(_payload) is distinct from 'object' then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;

  if _action <> 'rotate' or _actor_id is not null then
    perform 1 from apticket.profiles p where p.id = _actor_id and p.tenant_id = _tenant_id
      and p.is_active and p.session_version = _session_version for share;
    if not found then raise insufficient_privilege using message = 'vault_access_denied'; end if;
  end if;

  if _action = 'rotate' then
    if _ticket_id is not null then raise invalid_parameter_value using message = 'vault_invalid_payload'; end if;
    if _actor_id is not null and not exists (
      select 1 from apticket.user_roles ur join apticket.roles r on r.id = ur.role_id and r.tenant_id = ur.tenant_id
      where ur.user_id = _actor_id and ur.tenant_id = _tenant_id and r.is_system
    ) then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
  else
    v_permission := case when _action in ('detach','transfer') then 'edit' when _action = 'copy' then 'reveal' else _action end;
    if not apticket.has_permission(_actor_id, 'cofre_senhas', 'view')
       or not apticket.has_permission(_actor_id, 'cofre_senhas', v_permission)
       or not apticket.has_permission(_actor_id, 'clientes', 'view') then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
  end if;

  if _action = 'create' then
    if _expected_version is not null or not (_payload ?& array['company_id','title','category']) then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
    v_old.tags := '{}';
  else
    select e.* into v_old from apticket.vault_entries e where e.id = _entry_id and e.tenant_id = _tenant_id for update;
    if not found then raise no_data_found using message = 'vault_not_found'; end if;
    if _action <> 'rotate' and v_old.equipment_id is not null and not apticket.has_permission(_actor_id, 'equipamentos', 'view') then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
    if _expected_version is distinct from v_old.version then
      raise serialization_failure using message = 'vault_version_conflict';
    end if;
  end if;

  v_allowed := case _action
    when 'create' then v_edit_fields || array['company_id']
    when 'edit' then v_edit_fields
    when 'transfer' then v_transfer_fields
    when 'rotate' then v_cipher_fields
    when 'reveal' then array['field']
    when 'copy' then array['field']
    else '{}'::text[]
  end;
  if exists (
    select 1 from jsonb_each(_payload) as item(key, value)
    where not (item.key = any(v_allowed))
      or (jsonb_typeof(item.value) <> 'null' and jsonb_typeof(item.value) <> case item.key
        when 'port' then 'number' when 'tags' then 'array' else 'string' end)
  ) then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;
  if jsonb_typeof(_payload->'tags') = 'array' and exists (
    select 1 from jsonb_array_elements(_payload->'tags') tag where jsonb_typeof(tag) <> 'string'
  ) then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;
  if _payload->>'expires_at' is not null and _payload->>'expires_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;

  begin
    v_next := jsonb_populate_record(v_old, _payload);
  exception when data_exception then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end;

  if _action = 'detach' then v_next.equipment_id := null; end if;

  if _action = 'edit' and (v_old.equipment_id is not null and v_next.equipment_id is null) then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;
  if _action = 'transfer' and (
    not (_payload ?& v_transfer_fields) or v_next.company_id is null or v_next.company_id = v_old.company_id
  ) then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;
  if _action in ('transfer','rotate') and (
    (v_old.login_ciphertext is null) <> (v_next.login_ciphertext is null)
    or (v_old.secret_ciphertext is null) <> (v_next.secret_ciphertext is null)
    or (v_old.notes_ciphertext is null) <> (v_next.notes_ciphertext is null)
  ) then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;
  if _action = 'transfer' and (
    (v_old.login_ciphertext is not null and v_next.login_ciphertext = v_old.login_ciphertext)
    or (v_old.secret_ciphertext is not null and v_next.secret_ciphertext = v_old.secret_ciphertext)
    or (v_old.notes_ciphertext is not null and v_next.notes_ciphertext = v_old.notes_ciphertext)
  ) then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;

  if _action in ('create','transfer') then
    perform 1 from apticket.companies c where c.id = v_next.company_id and c.tenant_id = _tenant_id for key share;
    if not found then raise insufficient_privilege using message = 'vault_access_denied'; end if;
  end if;
  if v_next.equipment_id is not null and (_action = 'transfer' or v_next.equipment_id is distinct from v_old.equipment_id) then
    if not apticket.has_permission(_actor_id, 'equipamentos', 'view') then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
    perform 1 from apticket.equipments e where e.id = v_next.equipment_id and e.tenant_id = _tenant_id
      and e.company_id = v_next.company_id for key share;
    if not found then raise insufficient_privilege using message = 'vault_access_denied'; end if;
  end if;

  v_company_id := coalesce(v_old.company_id, v_next.company_id);
  if _ticket_id is not null then
    if not apticket.has_permission(_actor_id, 'tickets', 'view') then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
    perform 1 from apticket.tickets t where t.id = _ticket_id and t.tenant_id = _tenant_id
      and t.company_id = v_company_id for share;
    if not found then raise insufficient_privilege using message = 'vault_access_denied'; end if;
  end if;

  if _action in ('edit','detach','transfer','rotate') then
    v_previous_fields := to_jsonb(v_old);
    v_new_fields := to_jsonb(v_next);
    select coalesce(array_agg(regexp_replace(key, '_ciphertext$', '') order by key), '{}') into v_changed
    from unnest(v_edit_fields || array['company_id']) key
    where v_previous_fields->key is distinct from v_new_fields->key;
  end if;

  if _action = 'create' then
    -- Serialize retries even if the first caller lost its HTTP response.
    perform pg_advisory_xact_lock(hashtextextended('apticket-vault-create:' || _entry_id::text, 0));
    if exists (
      select 1 from apticket.vault_audit a
      where a.tenant_id = _tenant_id and a.entry_id = _entry_id and a.action = 'create'
        and a.actor_id = _actor_id and a.company_id = v_next.company_id
        and a.equipment_id is not distinct from v_next.equipment_id
        and a.ticket_id is not distinct from _ticket_id
    ) then
      return;
    end if;
    insert into apticket.vault_entries (
      id, tenant_id, company_id, equipment_id, title, category, address, port, tags, expires_at,
      login_ciphertext, secret_ciphertext, notes_ciphertext, created_by, updated_by
    ) values (
      _entry_id, _tenant_id, v_next.company_id, v_next.equipment_id, v_next.title, v_next.category, v_next.address,
      v_next.port, v_next.tags, v_next.expires_at, v_next.login_ciphertext, v_next.secret_ciphertext,
      v_next.notes_ciphertext, _actor_id, _actor_id
    );
  elsif _action = 'delete' then
    delete from apticket.vault_entries where tenant_id = _tenant_id and id = _entry_id;
  elsif _action in ('reveal','copy') then
    v_field := _payload->>'field';
    if v_field is null or v_field not in ('login','secret','notes') then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
    if (v_field = 'login' and not v_old.has_login) or (v_field = 'secret' and not v_old.has_secret)
       or (v_field = 'notes' and not v_old.has_notes) then
      raise no_data_found using message = 'vault_not_found';
    end if;
    v_changed := array[v_field];
  elsif _action = 'rotate' then
    if cardinality(v_changed) = 0 then raise invalid_parameter_value using message = 'vault_invalid_payload'; end if;
    update apticket.vault_entries set
      login_ciphertext = v_next.login_ciphertext, secret_ciphertext = v_next.secret_ciphertext, notes_ciphertext = v_next.notes_ciphertext,
      version = v_old.version + 1
    where tenant_id = _tenant_id and id = _entry_id;
  else
    update apticket.vault_entries set
      company_id = v_next.company_id, equipment_id = v_next.equipment_id, title = v_next.title, category = v_next.category,
      address = v_next.address, port = v_next.port, tags = v_next.tags, expires_at = v_next.expires_at,
      login_ciphertext = v_next.login_ciphertext, secret_ciphertext = v_next.secret_ciphertext, notes_ciphertext = v_next.notes_ciphertext,
      updated_by = _actor_id, updated_at = clock_timestamp(),
      version = v_old.version + 1
    where tenant_id = _tenant_id and id = _entry_id;
  end if;

  v_equipment_id := case when _action in ('create','edit') then v_next.equipment_id else v_old.equipment_id end;
  v_destination_id := case when _action = 'transfer' then v_next.company_id end;
  insert into apticket.vault_audit (
    tenant_id, actor_id, entry_id, company_id, destination_company_id, equipment_id, ticket_id, action, changed_fields
  ) values (
    _tenant_id, _actor_id, _entry_id, v_company_id, v_destination_id, v_equipment_id, _ticket_id, _action, v_changed
  );
exception when integrity_constraint_violation then
  -- PostgreSQL constraint details can include the full failing row.
  raise exception using errcode = sqlstate, message = 'vault_integrity_violation';
end $$;
alter function apticket.vault_apply(uuid,uuid,text,uuid,integer,jsonb,uuid,integer) owner to postgres;
revoke all on function apticket.vault_apply(uuid,uuid,text,uuid,integer,jsonb,uuid,integer) from public, anon, authenticated, service_role;
grant execute on function apticket.vault_apply(uuid,uuid,text,uuid,integer,jsonb,uuid,integer) to service_role;

insert into apticket.permissions (module, action, description) values
  ('cofre_senhas','view','Visualizar credenciais do cofre de senhas'),
  ('cofre_senhas','create','Cadastrar credenciais no cofre de senhas'),
  ('cofre_senhas','edit','Editar, desvincular e transferir credenciais do cofre de senhas'),
  ('cofre_senhas','reveal','Revelar e copiar conteúdo protegido do cofre de senhas'),
  ('cofre_senhas','delete','Excluir credenciais do cofre de senhas'),
  ('cofre_senhas','audit','Consultar auditoria do cofre de senhas');

insert into apticket.role_permissions (role_id, permission_id)
select r.id, p.id from apticket.roles r cross join apticket.permissions p
where r.is_system and p.module = 'cofre_senhas' on conflict do nothing;

-- Extend the current default-role seed without replacing other module rules.
do $migration$
declare
  v_definition text := pg_get_functiondef('apticket.seed_tenant_default_roles(uuid)'::regprocedure);
  v_agent_seed constant text := 'where module not in (''papeis'',''permissoes'',''usuarios''';
begin
  if strpos(v_definition, v_agent_seed) = 0 then
    raise exception 'vault_role_seed_definition_changed';
  end if;
  execute replace(v_definition, v_agent_seed, 'where module <> ''cofre_senhas'' and module not in (''papeis'',''permissoes'',''usuarios''');
end $migration$;

notify pgrst, 'reload schema';
commit;
