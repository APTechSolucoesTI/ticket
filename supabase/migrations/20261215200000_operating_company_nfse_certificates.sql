create table apticket.operating_company_nfse_certificates (
  operating_company_id uuid primary key,
  tenant_id uuid not null,
  certificate_tax_id text not null check (certificate_tax_id ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  expires_at timestamptz not null,
  encrypted_bundle text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  constraint nfse_certificates_company_tenant_fkey
    foreign key (operating_company_id, tenant_id)
    references apticket.operating_companies(id, tenant_id) on delete cascade
);

alter table apticket.operating_company_nfse_certificates enable row level security;
create policy apticket_session_required on apticket.operating_company_nfse_certificates
  as restrictive for all to authenticated
  using ((select apticket_auth_private.session_is_current()))
  with check ((select apticket_auth_private.session_is_current()));

revoke all on apticket.operating_company_nfse_certificates from public, anon, authenticated;
grant select, insert, update, delete on apticket.operating_company_nfse_certificates to service_role;

notify pgrst, 'reload schema';
