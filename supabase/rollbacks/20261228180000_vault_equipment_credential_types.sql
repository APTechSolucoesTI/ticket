begin;
set local lock_timeout = '5s';

do $guard$
begin
  if exists (
    select 1 from apticket.vault_entries
    where credential_type in ('access_point_admin','printer_admin','managed_switch_admin')
  ) then
    raise exception using errcode = '55000', message = 'vault_equipment_types_rollback_would_discard_data';
  end if;
end $guard$;

alter table apticket.vault_entries
  drop constraint vault_entries_credential_type_check,
  add constraint vault_entries_credential_type_check check (credential_type in (
    'generic','modem_admin','pppoe','wifi','vpn_user','vpn_shared_key','vpn_certificate',
    'network_admin','network_service','network_monitoring','custom'
  ));

commit;
