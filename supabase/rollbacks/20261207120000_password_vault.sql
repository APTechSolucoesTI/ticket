begin;
set local lock_timeout = '5s';

-- Deployment rollback keeps the schema once the vault has been used. This
-- script only removes an empty installation, with writes blocked while checking.
lock table apticket.vault_entries, apticket.vault_audit in access exclusive mode;
do $$
begin
  if exists (select 1 from apticket.vault_entries) or exists (select 1 from apticket.vault_audit) then
    raise exception using errcode = '55000', message = 'vault_rollback_requires_empty_tables';
  end if;
end $$;

do $rollback$
declare
  v_definition text := pg_get_functiondef('apticket.seed_tenant_default_roles(uuid)'::regprocedure);
  v_exclusion constant text := 'module <> ''cofre_senhas'' and ';
begin
  if strpos(v_definition, v_exclusion) = 0 then
    raise exception 'vault_role_seed_definition_changed';
  end if;
  execute replace(v_definition, v_exclusion, '');
end $rollback$;

alter table apticket.role_permissions disable trigger role_permissions_protect_system;
delete from apticket.permissions where module = 'cofre_senhas';
alter table apticket.role_permissions enable trigger role_permissions_protect_system;

drop function apticket.vault_apply(uuid,uuid,text,uuid,integer,jsonb,uuid,integer);
drop table apticket.vault_audit;
drop function apticket_security_private.vault_validate_denial();
drop table apticket.vault_entries;
drop function apticket_security_private.vault_valid_tags(text[]);
drop function apticket_security_private.vault_valid_envelope(text);
alter table apticket.equipments drop constraint equipments_vault_scope_key;

notify pgrst, 'reload schema';
commit;
