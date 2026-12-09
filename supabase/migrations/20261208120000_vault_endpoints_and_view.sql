begin;
set local lock_timeout = '5s';

create function apticket_security_private.vault_valid_endpoints(_endpoints jsonb)
returns boolean language sql immutable strict set search_path = pg_catalog as $$
  select case
    when jsonb_typeof(_endpoints) <> 'array' then false
    when jsonb_array_length(_endpoints) > 20 then false
    else not exists (
      select 1 from jsonb_array_elements(_endpoints) item(endpoint)
      where not case
        when jsonb_typeof(endpoint) <> 'object' then false
        when endpoint - array['label','address','port'] <> '{}'::jsonb then false
        when endpoint->>'label' is not null and (
          jsonb_typeof(endpoint->'label') <> 'string'
          or length(endpoint->>'label') > 80 or endpoint->>'label' !~ '[^[:space:]]'
        ) then false
        when endpoint->>'address' is not null and (
          jsonb_typeof(endpoint->'address') <> 'string'
          or length(endpoint->>'address') > 512 or endpoint->>'address' !~ '[^[:space:]]'
        ) then false
        when endpoint->>'port' is null then endpoint->>'address' is not null
        when jsonb_typeof(endpoint->'port') <> 'number' then false
        else (endpoint->>'port')::numeric between 1 and 65535
          and (endpoint->>'port')::numeric = trunc((endpoint->>'port')::numeric)
      end
    )
  end;
$$;

create function apticket_security_private.vault_search_text(_title text, _subcategory text, _endpoints jsonb)
returns text language sql immutable set search_path = pg_catalog as $$
  select concat_ws(E'\n', _title, _subcategory, (
    select string_agg(concat_ws(E'\n', endpoint->>'label', endpoint->>'address', endpoint->>'port'), E'\n' order by position)
    from jsonb_array_elements(
      case when jsonb_typeof(_endpoints) = 'array' then _endpoints else '[]'::jsonb end
    ) with ordinality as item(endpoint, position)
  ));
$$;

alter function apticket_security_private.vault_valid_endpoints(jsonb) owner to postgres;
alter function apticket_security_private.vault_search_text(text,text,jsonb) owner to postgres;
revoke all on function apticket_security_private.vault_valid_endpoints(jsonb),
  apticket_security_private.vault_search_text(text,text,jsonb) from public, anon, authenticated, service_role;

alter table apticket.vault_entries
  add column endpoints jsonb not null default '[]',
  add column subcategory text check (length(subcategory) <= 80 and subcategory ~ '[^[:space:]]');

update apticket.vault_entries
set endpoints = jsonb_build_array(jsonb_build_object('address', address, 'port', port))
where address is not null or port is not null;

alter table apticket.vault_entries
  add constraint vault_entries_endpoints_check check (case
    when apticket_security_private.vault_valid_endpoints(endpoints) then
      address is not distinct from (endpoints->0->>'address')
      and port is not distinct from ((endpoints->0->>'port')::numeric::integer)
    else false
  end),
  add column search_text text not null generated always as (
    apticket_security_private.vault_search_text(title, subcategory, endpoints)
  ) stored;

alter table apticket.vault_audit
  drop constraint vault_audit_action_check,
  drop constraint vault_audit_changed_fields_check,
  add constraint vault_audit_action_check
    check (action in ('create','edit','detach','transfer','delete','detail','reveal','copy','rotate','denied')),
  add constraint vault_audit_changed_fields_check
    check (array_position(changed_fields, null) is null and changed_fields <@
      array['company_id','equipment_id','title','category','subcategory','endpoints','address','port','tags','expires_at','login','secret','notes']),
  add constraint vault_audit_detail_fields_check
    check (action <> 'detail' or cardinality(changed_fields) = 0);

create or replace function apticket.vault_apply(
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
  v_edit_fields constant text[] := array['equipment_id','title','category','subcategory','endpoints','address','port','tags','expires_at'] || v_cipher_fields;
  v_transfer_fields constant text[] := array['company_id','equipment_id'] || v_cipher_fields;
  v_allowed text[];
begin
  if _tenant_id is null or _entry_id is null or _action is null
     or _action not in ('create','edit','detach','transfer','delete','detail','reveal','copy','rotate')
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
    v_permission := case
      when _action in ('detach','transfer') then 'edit'
      when _action = 'copy' then 'reveal'
      when _action = 'detail' then 'view'
      else _action
    end;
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
    v_old.endpoints := '[]';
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
        when 'port' then 'number' when 'tags' then 'array' when 'endpoints' then 'array' else 'string' end)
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

  if _payload ? 'endpoints' then
    if apticket_security_private.vault_valid_endpoints(v_next.endpoints) is distinct from true then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
  elsif v_next.address is distinct from v_old.address or v_next.port is distinct from v_old.port then
    -- An older caller can update only the first pair. Leave the other pairs in order.
    if v_next.address is null and v_next.port is null then
      v_next.endpoints := v_old.endpoints - 0;
    else
      v_next.endpoints := jsonb_set(v_old.endpoints, array['0'],
        coalesce(v_old.endpoints->0, '{}'::jsonb)
        || jsonb_build_object('address', v_next.address, 'port', v_next.port));
    end if;
  end if;

  if _action in ('create','edit') then
    v_next.address := v_next.endpoints->0->>'address';
    v_next.port := (v_next.endpoints->0->>'port')::numeric::integer;
  end if;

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
      id, tenant_id, company_id, equipment_id, title, category, subcategory, endpoints, address, port, tags, expires_at,
      login_ciphertext, secret_ciphertext, notes_ciphertext, created_by, updated_by
    ) values (
      _entry_id, _tenant_id, v_next.company_id, v_next.equipment_id, v_next.title, v_next.category,
      v_next.subcategory, v_next.endpoints, v_next.address, v_next.port, v_next.tags, v_next.expires_at,
      v_next.login_ciphertext, v_next.secret_ciphertext,
      v_next.notes_ciphertext, _actor_id, _actor_id
    );
  elsif _action = 'delete' then
    delete from apticket.vault_entries where tenant_id = _tenant_id and id = _entry_id;
  elsif _action = 'detail' then
    null;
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
      subcategory = v_next.subcategory, endpoints = v_next.endpoints,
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

notify pgrst, 'reload schema';
commit;
