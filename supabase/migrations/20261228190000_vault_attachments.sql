begin;
set local lock_timeout = '5s';

alter table apticket.vault_entries add constraint vault_entries_attachment_scope_key unique(id, tenant_id);
create table apticket.vault_entry_attachments (
  id uuid primary key,
  entry_id uuid not null,
  tenant_id uuid not null,
  filename text not null check (length(filename) between 1 and 200 and filename not in ('.','..')
    and filename !~ '[[:cntrl:]/]' and position(chr(92) in filename) = 0),
  description text not null check (length(description) between 1 and 200 and description ~ '[^[:space:]]'),
  size_bytes integer not null check (size_bytes between 1 and 2097152),
  ciphertext text not null check (
    length(ciphertext) <= 2796300 and ciphertext ~ '^v1\.[A-Za-z0-9_-]{1,48}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$'
    and length(split_part(ciphertext, '.', 5)) = (size_bytes * 4 + 2) / 3
  ),
  created_at timestamptz not null default now(),
  constraint vault_entry_attachments_entry_fk foreign key(entry_id, tenant_id)
    references apticket.vault_entries(id, tenant_id) on delete cascade
);
alter table apticket.vault_entry_attachments owner to postgres;
alter table apticket.vault_entry_attachments enable row level security;
revoke all on apticket.vault_entry_attachments from public, anon, authenticated, service_role;
grant select on apticket.vault_entry_attachments to service_role;
create policy vault_entry_attachments_server_read on apticket.vault_entry_attachments for select to service_role using (true);
create policy apticket_session_required on apticket.vault_entry_attachments
  as restrictive for all to authenticated using ((select apticket_auth_private.session_is_current()))
  with check ((select apticket_auth_private.session_is_current()));
create index vault_entry_attachments_entry_idx on apticket.vault_entry_attachments(entry_id, tenant_id, created_at, id);

create function apticket_security_private.vault_update_attachments(_entry uuid, _tenant uuid, _changes jsonb, _rotate boolean)
returns void language plpgsql set search_path = pg_catalog as $$
declare
  affected integer;
  expected integer;
begin
  if jsonb_typeof(_changes) is distinct from 'object' then
    raise invalid_parameter_value using message = 'vault_invalid_attachments';
  end if;
  if _rotate then
    select count(*) into expected from jsonb_object_keys(_changes);
    if expected not between 1 and 5 then
      raise invalid_parameter_value using message = 'vault_invalid_attachments';
    end if;
    update apticket.vault_entry_attachments a set ciphertext = c.value
    from jsonb_each_text(_changes) c
    where a.entry_id = _entry and a.tenant_id = _tenant and a.id::text = c.key
      and a.ciphertext is distinct from c.value;
    get diagnostics affected = row_count;
    if affected <> expected then
      raise invalid_parameter_value using message = 'vault_invalid_attachments';
    end if;
    return;
  end if;
  if (_changes - array['add','update','remove']) <> '{}'::jsonb or
     jsonb_typeof(_changes->'add') is distinct from 'array' or
     jsonb_typeof(_changes->'update') is distinct from 'array' or
     jsonb_typeof(_changes->'remove') is distinct from 'array' then
    raise invalid_parameter_value using message = 'vault_invalid_attachments';
  end if;
  if greatest(jsonb_array_length(_changes->'add'),jsonb_array_length(_changes->'update'),
    jsonb_array_length(_changes->'remove')) > 5 then
    raise invalid_parameter_value using message = 'vault_invalid_attachments';
  end if;
  delete from apticket.vault_entry_attachments
  where entry_id = _entry and tenant_id = _tenant
    and id in (select value::uuid from jsonb_array_elements_text(_changes->'remove'));
  get diagnostics affected = row_count;
  if affected <> jsonb_array_length(_changes->'remove') then
    raise invalid_parameter_value using message = 'vault_invalid_attachments';
  end if;
  update apticket.vault_entry_attachments a set description = u.description
  from jsonb_to_recordset(_changes->'update') as u(id uuid, description text)
  where a.entry_id = _entry and a.tenant_id = _tenant and a.id = u.id;
  get diagnostics affected = row_count;
  if affected <> jsonb_array_length(_changes->'update') then
    raise invalid_parameter_value using message = 'vault_invalid_attachments';
  end if;
  insert into apticket.vault_entry_attachments(id,entry_id,tenant_id,filename,description,size_bytes,ciphertext)
  select id,_entry,_tenant,filename,description,size_bytes,ciphertext
  from jsonb_to_recordset(_changes->'add') as a(id uuid,filename text,description text,size_bytes integer,ciphertext text);
  if exists (
    select 1 from apticket.vault_entry_attachments where entry_id = _entry and tenant_id = _tenant
    having count(*) > 5 or sum(size_bytes) > 5242880
  ) then
    raise invalid_parameter_value using message = 'vault_attachment_limit';
  end if;
exception when data_exception then
  raise invalid_parameter_value using message = 'vault_invalid_attachments';
end $$;

alter function apticket_security_private.vault_update_attachments(uuid,uuid,jsonb,boolean) owner to postgres;
revoke all on function apticket_security_private.vault_update_attachments(uuid,uuid,jsonb,boolean) from public, anon, authenticated, service_role;

alter table apticket.vault_audit drop constraint vault_audit_changed_fields_check,
  add constraint vault_audit_changed_fields_check check (
    array_position(changed_fields, null) is null and changed_fields <@
    array['company_id','equipment_id','equipment_ids','title','category','subcategory','endpoints',
      'address','port','tags','expires_at','login','secret','notes',
      'credential_type','type_label','purpose','attributes','custom_fields','attachments']
  );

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
  v_detached_equipment_id uuid;
  v_old_equipment_ids uuid[] := '{}';
  v_next_equipment_ids uuid[];
  v_equipment_count integer;
  v_destination_id uuid;
  v_permission text;
  v_field text;
  v_attachment_id uuid;
  v_custom_id text;
  v_custom_label text;
  v_field_events jsonb := '[]';
  v_changed text[] := '{}';
  v_previous_fields jsonb;
  v_new_fields jsonb;
  v_cipher_fields constant text[] := array['login_ciphertext','secret_ciphertext','notes_ciphertext'];
  v_edit_fields constant text[] := array['equipment_id','title','category','subcategory','endpoints','address','port','tags','expires_at',
    'credential_type','type_label','purpose','attributes','custom_fields','custom_ciphertexts'] || v_cipher_fields;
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
    v_old.credential_type := 'generic';
    v_old.attributes := '{}';
    v_old.custom_fields := '[]';
    v_old.custom_ciphertexts := '{}';
  else
    select e.* into v_old from apticket.vault_entries e where e.id = _entry_id and e.tenant_id = _tenant_id for update;
    if not found then raise no_data_found using message = 'vault_not_found'; end if;
    if _action <> 'rotate' and v_old.equipment_id is not null and not apticket.has_permission(_actor_id, 'equipamentos', 'view') then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
    if _expected_version is distinct from v_old.version then
      raise serialization_failure using message = 'vault_version_conflict';
    end if;
    if _action in ('edit','detach','transfer') then
      select coalesce(array_agg(l.equipment_id order by l.equipment_id), '{}') into v_old_equipment_ids
      from apticket.vault_entry_equipments l where l.entry_id = _entry_id and l.tenant_id = _tenant_id;
    end if;
  end if;

  v_allowed := case _action
    when 'create' then v_edit_fields || array['company_id','equipment_ids','attachments']
    when 'edit' then v_edit_fields || array['equipment_ids','attachments']
    when 'detach' then array['equipment_id']
    when 'transfer' then v_transfer_fields || array['equipment_ids','custom_ciphertexts']
    when 'rotate' then v_cipher_fields || array['custom_ciphertexts','attachment_ciphertexts']
    when 'reveal' then array['field','attachment_id']
    when 'copy' then array['field']
    else '{}'::text[]
  end;
  if exists (
    select 1 from jsonb_each(_payload) as item(key, value)
    where not (item.key = any(v_allowed))
      or (jsonb_typeof(item.value) <> 'null' and jsonb_typeof(item.value) <> case item.key
        when 'port' then 'number' when 'tags' then 'array' when 'endpoints' then 'array'
        when 'equipment_ids' then 'array' when 'custom_fields' then 'array'
        when 'attributes' then 'object' when 'custom_ciphertexts' then 'object'
        when 'attachments' then 'object' when 'attachment_ciphertexts' then 'object' else 'string' end)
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

  if _action in ('create','edit') and _payload ? 'custom_ciphertexts' and not (_payload ? 'custom_fields') then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;

  if _payload ? 'custom_ciphertexts' then
    if jsonb_typeof(v_next.custom_ciphertexts) is distinct from 'object' then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
    if exists (
      select 1 from jsonb_each(v_next.custom_ciphertexts) e
      where jsonb_typeof(e.value) <> 'string'
        or apticket_security_private.vault_valid_envelope(e.value #>> '{}') is distinct from true
    ) then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
  end if;

  if _payload ? 'custom_fields' then
    v_next.custom_fields := apticket_security_private.vault_prepare_custom_fields(
      v_next.custom_fields, v_old.custom_fields, v_old.custom_ciphertexts, v_next.custom_ciphertexts
    );
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'label', coalesce(f.new_label, f.old_label), 'action',
      case
        when not (v_next.custom_ciphertexts ? f.id) then 'removed'
        when not (v_old.custom_ciphertexts ? f.id) then 'added'
        else 'rotated'
      end
    ) order by f.id), '[]') into v_field_events
    from (
      select coalesce(n->>'id', o->>'id') as id, n->>'label' as new_label, o->>'label' as old_label
      from jsonb_array_elements(v_next.custom_fields) n
      full join jsonb_array_elements(v_old.custom_fields) o on n->>'id' = o->>'id'
    ) f
    where v_next.custom_ciphertexts->f.id is distinct from v_old.custom_ciphertexts->f.id;
  end if;

  if _action in ('transfer','rotate') and (
    not (v_next.custom_ciphertexts ?& array(select jsonb_object_keys(v_old.custom_ciphertexts)))
    or not (v_old.custom_ciphertexts ?& array(select jsonb_object_keys(v_next.custom_ciphertexts)))
    or (_action = 'transfer' and exists (
      select 1 from jsonb_each(v_old.custom_ciphertexts) f
      where f.value = v_next.custom_ciphertexts->f.key
    ))
  ) then
    raise invalid_parameter_value using message = 'vault_invalid_payload';
  end if;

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

  v_next_equipment_ids := v_old_equipment_ids;
  if _payload ? 'equipment_ids' then
    if not (_payload ? 'equipment_id') or jsonb_typeof(_payload->'equipment_ids') is distinct from 'array' then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
    if jsonb_array_length(_payload->'equipment_ids') > 100 or exists (
      select 1 from jsonb_array_elements(_payload->'equipment_ids') item where jsonb_typeof(item) <> 'string'
    ) then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
    begin
      select coalesce(array_agg(distinct item::uuid order by item::uuid), '{}') into v_next_equipment_ids
      from jsonb_array_elements_text(_payload->'equipment_ids') item;
    exception when data_exception then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end;
    if cardinality(v_next_equipment_ids) <> jsonb_array_length(_payload->'equipment_ids') or
       (v_next.equipment_id is null and cardinality(v_next_equipment_ids) <> 0) or
       (v_next.equipment_id is not null and not (v_next.equipment_id = any(v_next_equipment_ids))) then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
  elsif _action in ('create','transfer') then
    v_next_equipment_ids := array_remove(array[v_next.equipment_id], null);
  elsif _action = 'edit' and v_next.equipment_id is distinct from v_old.equipment_id then
    -- A legacy single-link replacement preserves the other linked devices.
    select coalesce(array_agg(distinct item order by item), '{}') into v_next_equipment_ids
    from unnest(array_remove(v_old_equipment_ids, v_old.equipment_id) || v_next.equipment_id) as item
    where item is not null;
  elsif _action = 'detach' then
    v_detached_equipment_id := v_next.equipment_id;
    if _payload ? 'equipment_id' and (v_detached_equipment_id is null or
       not (v_detached_equipment_id = any(v_old_equipment_ids))) then
      raise invalid_parameter_value using message = 'vault_invalid_payload';
    end if;
    v_next_equipment_ids := array_remove(v_old_equipment_ids, v_detached_equipment_id);
    v_next.equipment_id := case when v_detached_equipment_id = v_old.equipment_id
      then v_next_equipment_ids[1] else v_old.equipment_id end;
  end if;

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
  if cardinality(v_next_equipment_ids) > 0 and
      (_action = 'transfer' or v_next_equipment_ids is distinct from v_old_equipment_ids) then
    if not apticket.has_permission(_actor_id, 'equipamentos', 'view') then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
    perform 1 from apticket.equipments e where e.id = any(v_next_equipment_ids) and e.tenant_id = _tenant_id
      and e.company_id = v_next.company_id order by e.id for key share;
    get diagnostics v_equipment_count = row_count;
    if v_equipment_count <> cardinality(v_next_equipment_ids) then
      raise insufficient_privilege using message = 'vault_access_denied';
    end if;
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
    select coalesce(array_agg(case when key = 'custom_ciphertexts' then 'custom_fields'
      else regexp_replace(key, '_ciphertext$', '') end order by key), '{}') into v_changed
    from unnest(v_edit_fields || array['company_id']) key
    where v_previous_fields->key is distinct from v_new_fields->key;
    if cardinality(array_positions(v_changed, 'custom_fields')) > 1 then
      v_changed := array_append(array_remove(v_changed, 'custom_fields'), 'custom_fields');
    end if;
    if v_next_equipment_ids is distinct from v_old_equipment_ids and
       greatest(cardinality(v_old_equipment_ids), cardinality(v_next_equipment_ids)) > 1 then
      v_changed := array_append(v_changed, 'equipment_ids');
    end if;
  end if;

  if _action = 'rotate' and _payload ? 'attachment_ciphertexts' then
    perform apticket_security_private.vault_update_attachments(_entry_id, _tenant_id, _payload->'attachment_ciphertexts', true);
    v_changed := array_append(v_changed, 'attachments');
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
      login_ciphertext, secret_ciphertext, notes_ciphertext, created_by, updated_by,
      credential_type, type_label, purpose, attributes, custom_fields, custom_ciphertexts
    ) values (
      _entry_id, _tenant_id, v_next.company_id, v_next.equipment_id, v_next.title, v_next.category,
      v_next.subcategory, v_next.endpoints, v_next.address, v_next.port, v_next.tags, v_next.expires_at,
      v_next.login_ciphertext, v_next.secret_ciphertext,
      v_next.notes_ciphertext, _actor_id, _actor_id,
      v_next.credential_type, v_next.type_label, v_next.purpose, v_next.attributes,
      v_next.custom_fields, v_next.custom_ciphertexts
    );
  elsif _action = 'delete' then
    delete from apticket.vault_entries where tenant_id = _tenant_id and id = _entry_id;
  elsif _action = 'detail' then
    null;
  elsif _action in ('reveal','copy') then
    v_field := _payload->>'field';
    if _payload ? 'attachment_id' then
      if _payload ? 'field' then raise invalid_parameter_value using message = 'vault_invalid_payload'; end if;
      v_attachment_id := (_payload->>'attachment_id')::uuid;
      if not exists (select 1 from apticket.vault_entry_attachments
        where id = v_attachment_id and entry_id = _entry_id and tenant_id = _tenant_id) then
        raise no_data_found using message = 'vault_not_found';
      end if;
      v_field := 'attachments';
      v_field_events := jsonb_build_array(jsonb_build_object(
        'id', v_attachment_id, 'label', 'Arquivo anexado', 'action', 'reveal'
      ));
    elsif v_field ~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_custom_id := substr(v_field, 8);
      if not (v_old.custom_ciphertexts ? v_custom_id) then
        raise no_data_found using message = 'vault_not_found';
      end if;
      select f->>'label' into strict v_custom_label from jsonb_array_elements(v_old.custom_fields) f
      where f->>'id' = v_custom_id;
      v_field_events := jsonb_build_array(jsonb_build_object(
        'id', v_custom_id, 'label', v_custom_label, 'action', _action
      ));
      v_field := 'custom_fields';
    elsif v_field is null or v_field not in ('login','secret','notes') then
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
      custom_ciphertexts = v_next.custom_ciphertexts,
      version = v_old.version + 1
    where tenant_id = _tenant_id and id = _entry_id;
  else
    if _action = 'transfer' then
      delete from apticket.vault_entry_equipments where entry_id = _entry_id and tenant_id = _tenant_id;
    end if;
    update apticket.vault_entries set
      company_id = v_next.company_id, equipment_id = v_next.equipment_id, title = v_next.title, category = v_next.category,
      subcategory = v_next.subcategory, endpoints = v_next.endpoints,
      address = v_next.address, port = v_next.port, tags = v_next.tags, expires_at = v_next.expires_at,
      login_ciphertext = v_next.login_ciphertext, secret_ciphertext = v_next.secret_ciphertext, notes_ciphertext = v_next.notes_ciphertext,
      credential_type = v_next.credential_type, type_label = v_next.type_label, purpose = v_next.purpose,
      attributes = v_next.attributes, custom_fields = v_next.custom_fields, custom_ciphertexts = v_next.custom_ciphertexts,
      updated_by = _actor_id, updated_at = clock_timestamp(),
      version = v_old.version + 1
    where tenant_id = _tenant_id and id = _entry_id;
  end if;

  if _action in ('create','edit','detach','transfer') and v_next_equipment_ids is distinct from v_old_equipment_ids then
    delete from apticket.vault_entry_equipments where entry_id = _entry_id and tenant_id = _tenant_id
      and not (equipment_id = any(v_next_equipment_ids));
    insert into apticket.vault_entry_equipments (entry_id, tenant_id, company_id, equipment_id)
      select _entry_id, _tenant_id, v_next.company_id, item from unnest(v_next_equipment_ids) item
      on conflict (entry_id, equipment_id) do nothing;
  end if;

  if _payload ? 'attachments' then
    perform apticket_security_private.vault_update_attachments(_entry_id, _tenant_id, _payload->'attachments', false);
    v_changed := array_append(v_changed, 'attachments');
  end if;

  v_equipment_id := case
    when _action in ('create','edit') then v_next.equipment_id
    when _action = 'detach' then v_detached_equipment_id
    else v_old.equipment_id end;
  v_destination_id := case when _action = 'transfer' then v_next.company_id end;
  insert into apticket.vault_audit (
    tenant_id, actor_id, entry_id, company_id, destination_company_id, equipment_id, ticket_id, action, changed_fields, protected_field_events
  ) values (
    _tenant_id, _actor_id, _entry_id, v_company_id, v_destination_id, v_equipment_id, _ticket_id, _action, v_changed, v_field_events
  );
exception when integrity_constraint_violation then
  -- PostgreSQL constraint details can include the full failing row.
  raise exception using errcode = sqlstate, message = 'vault_integrity_violation';
end $$;

notify pgrst, 'reload schema';
commit;
