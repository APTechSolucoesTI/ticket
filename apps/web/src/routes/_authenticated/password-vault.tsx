import { createFileRoute } from "@tanstack/react-router";
import { EmptyState, ErrorState } from "@/components/data-state";
import { PageHeader } from "@/components/empty-stub";
import { VaultPanel } from "@/components/vault/vault-panel";
import { passwordVaultSearchSchema } from "@/lib/password-vault-context";
import { canViewPasswordVault } from "@/lib/permission-catalog";
import { usePermissions } from "@/lib/use-permissions";

export const Route = createFileRoute("/_authenticated/password-vault")({
  validateSearch: passwordVaultSearchSchema,
  head: () => ({ meta: [{ title: "Cofre de Senhas - APTicket" }] }),
  component: PasswordVaultPage,
  errorComponent: PasswordVaultError,
});

function PasswordVaultPage() {
  const context = Route.useSearch();
  const navigate = Route.useNavigate();
  const permissions = usePermissions();

  if (!canViewPasswordVault(permissions.has, context)) {
    return (
      <div className="space-y-4 p-4 sm:p-6">
        <PageHeader title="Cofre de Senhas" />
        <EmptyState
          title="Sem acesso a este contexto"
          description="Solicite acesso aos cadastros vinculados para consultar este contexto do cofre."
          action={{
            label: "Voltar ao Cofre de Senhas",
            onClick: () => void navigate({ search: {} }),
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <VaultPanel
        key={JSON.stringify([context.companyId, context.equipmentId, context.ticketId])}
        standalone
        {...context}
      />
    </div>
  );
}

function PasswordVaultError() {
  const navigate = Route.useNavigate();

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title="Cofre de Senhas" />
      <ErrorState
        title="Não foi possível abrir o cofre"
        description="Confira o endereço ou abra a listagem do cofre."
        action={{
          label: "Abrir Cofre de Senhas",
          onClick: () => void navigate({ search: {}, replace: true }),
        }}
      />
    </div>
  );
}
