import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { DialogWindowDock } from "@/components/ui/dialog";
import { VaultAccessDialog } from "@/components/vault/vault-access-dialog";
import { VaultEditDialog } from "@/components/vault/vault-edit-dialog";
import type { VaultEntry } from "@/components/vault/vault-model";
import { VaultPanel } from "@/components/vault/vault-panel";
import { AuthProvider } from "@/lib/auth";
import { clearToken, setToken } from "@/lib/session";

const entry: VaultEntry = {
  id: "entry-id",
  company_id: "company-id",
  company_name: "Empresa de teste",
  equipment_id: null,
  equipment_name: null,
  title: "Servidor de teste",
  category: "server",
  address: "legacy.example.test",
  port: 993,
  tags: [],
  expires_at: null,
  has_login: true,
  has_secret: true,
  has_notes: false,
  created_by: "user-id",
  updated_by: "user-id",
  created_at: "2026-12-07T00:00:00Z",
  updated_at: "2026-12-07T00:00:00Z",
  version: 7,
};
const token = btoa(
  JSON.stringify({
    sub: "user-id",
    email: "fixture@example.test",
    tenant_id: "tenant-id",
    app: "apticket",
    exp: 4102444800,
  }),
);
setToken(`fixture.${token}.synthetic`);
Object.assign(window, { clearVaultSession: clearToken });

function Fixture() {
  const [open, setOpen] = useState<"access" | "edit" | "create" | "panel" | "central" | null>(null);
  return (
    <>
      <button id="vault-trigger" type="button" onClick={() => setOpen("access")}>
        Abrir credencial
      </button>
      <button type="button" onClick={() => setOpen("edit")}>
        Editar teste
      </button>
      <button type="button" onClick={() => setOpen("create")}>
        Cadastrar teste
      </button>
      <button type="button" onClick={() => setOpen("panel")}>
        Abrir listagem
      </button>
      <button type="button" onClick={() => setOpen("central")}>
        Abrir listagem central
      </button>
      {open === "panel" && (
        <AuthProvider>
          <VaultPanel standalone companyId={entry.company_id} ticketId="ticket-id" />
        </AuthProvider>
      )}
      {open === "central" && (
        <AuthProvider>
          <VaultPanel standalone />
        </AuthProvider>
      )}
      {open === "access" && (
        <VaultAccessDialog
          entry={entry}
          ticketId="ticket-id"
          allowReveal
          onClose={() => setOpen(null)}
          onActivity={() => undefined}
          restoreFocus={(event) => {
            event.preventDefault();
            document.getElementById("vault-trigger")?.focus();
          }}
        />
      )}
      {(open === "edit" || open === "create") && (
        <VaultEditDialog
          entry={open === "edit" ? entry : undefined}
          scope={open === "edit" ? { companyId: entry.company_id, ticketId: "ticket-id" } : {}}
          contextLabels={{}}
          canUseEquipment
          queryScope={["fixture-vault"]}
          onClose={() => setOpen(null)}
          onSuccess={() => setOpen(null)}
          onRefresh={() => undefined}
          restoreFocus={() => undefined}
        />
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>
    <Fixture />
    <DialogWindowDock />
  </QueryClientProvider>,
);
