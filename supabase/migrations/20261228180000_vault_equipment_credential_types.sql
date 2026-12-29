begin;
set local lock_timeout = '5s';

alter table apticket.vault_entries
  drop constraint vault_entries_credential_type_check,
  add constraint vault_entries_credential_type_check check (credential_type in (
    'generic','modem_admin','pppoe','wifi','vpn_user','vpn_shared_key','vpn_certificate',
    'network_admin','network_service','network_monitoring','custom',
    'access_point_admin','printer_admin','managed_switch_admin'
  ));

commit;
