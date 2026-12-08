import { useId, useState, type FormEvent } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { backendClient } from "@/lib/backend-client";
import { useVaultAction } from "./use-vault-action";
import {
  VaultActionError,
  VaultOptionSelect,
  vaultButtonClass,
  vaultInputClass,
} from "./vault-controls";
import {
  buildVaultPath,
  vaultCurrentPasswordMax,
  vaultErrorMessage,
  type VaultEntry,
  type VaultOption,
} from "./vault-model";

export type VaultManageIntent = "delete" | "detach" | "transfer";

const texts = {
  delete: {
    title: "Excluir credencial",
    description: "Os campos e os vínculos desta credencial serão removidos definitivamente.",
    confirm: "Excluir credencial",
    busy: "Excluindo…",
    success: "Credencial excluída.",
  },
  detach: {
    title: "Desvincular equipamento",
    description:
      "A credencial continuará disponível no cofre do cliente sem vínculo com o equipamento.",
    confirm: "Desvincular equipamento",
    busy: "Desvinculando…",
    success: "Equipamento desvinculado.",
  },
  transfer: {
    title: "Transferir credencial",
    description:
      "A credencial ficará disponível no cofre do cliente de destino. Selecione um equipamento desse cliente se quiser manter um vínculo.",
    confirm: "Transferir credencial",
    busy: "Transferindo…",
    success: "Credencial transferida.",
  },
};

export function VaultManageDialog({
  intent,
  entry,
  ticketId,
  canUseEquipment,
  queryScope,
  onClose,
  restoreFocus,
  onSuccess,
  onRefresh,
}: {
  intent: VaultManageIntent;
  entry: VaultEntry;
  ticketId?: string;
  canUseEquipment: boolean;
  queryScope: readonly string[];
  onClose: () => void;
  restoreFocus: (event: Event) => void;
  onSuccess: (message: string) => void;
  onRefresh: () => void;
}) {
  const id = useId();
  const action = useVaultAction(onClose);
  const [company, setCompany] = useState<VaultOption | null>(null);
  const [equipment, setEquipment] = useState<VaultOption | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const text = texts[intent];

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (intent === "transfer" && (!company || !currentPassword)) return;
    const pending = action.start();
    if (!pending) return;
    setError(null);
    const path = `/vault/entries/${entry.id}`;
    const data = { version: entry.version, ticketId };
    try {
      const request =
        intent === "delete"
          ? backendClient.delete(buildVaultPath(path, data))
          : backendClient.post(
              `${path}/${intent}`,
              intent === "transfer"
                ? {
                    ...data,
                    companyId: company?.id,
                    equipmentId: equipment?.id ?? null,
                    currentPassword,
                  }
                : data,
            );
      setCurrentPassword("");
      await request;
      if (pending.isCurrent()) onSuccess(text.success);
      else if (pending.isSameIdentity()) onRefresh();
    } catch (failure) {
      if (pending.isCurrent()) {
        onRefresh();
        setError(vaultErrorMessage(failure, "Não foi possível concluir esta operação no cofre."));
      }
    } finally {
      pending.finish();
    }
  }

  function dismiss() {
    if (action.isBusy()) return;
    action.cancel();
    setCurrentPassword("");
    onClose();
  }

  const onOpenChange = (open: boolean) => {
    if (!open) dismiss();
  };
  const actions = (
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        type="button"
        variant="outline"
        className={vaultButtonClass}
        onClick={dismiss}
        disabled={action.busy}
      >
        Cancelar
      </Button>
      <Button
        type="submit"
        variant={intent === "delete" ? "destructive" : "default"}
        className={vaultButtonClass}
        disabled={action.busy || (intent === "transfer" && (!company || !currentPassword))}
      >
        {action.busy ? text.busy : text.confirm}
      </Button>
    </div>
  );

  if (intent === "transfer") {
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent
          windowControls={false}
          showCloseButton={false}
          onCloseAutoFocus={restoreFocus}
          onEscapeKeyDown={(event) => {
            if (action.isBusy()) event.preventDefault();
          }}
          className="rounded-lg motion-reduce:animate-none"
        >
          <DialogHeader>
            <DialogTitle className="border-0 bg-transparent p-0 text-xl font-semibold tracking-tight normal-case text-foreground">
              {text.title}
            </DialogTitle>
            <DialogDescription>{text.description}</DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={confirm}>
            <p className="break-words rounded-md border bg-muted/25 p-3 text-sm font-medium">
              {entry.title}
            </p>
            <VaultOptionSelect
              kind="companies"
              label="Cliente de destino"
              emptyLabel="Selecione o cliente"
              queryScope={queryScope}
              value={company}
              onChange={(next) => {
                setCompany(next);
                setEquipment(null);
              }}
              excludeId={entry.company_id}
              required
              disabled={action.busy}
            />
            {canUseEquipment && (
              <VaultOptionSelect
                key={company?.id}
                kind="equipments"
                label="Equipamento de destino"
                emptyLabel={company ? "Sem equipamento" : "Selecione o cliente primeiro"}
                queryScope={queryScope}
                companyId={company?.id}
                value={equipment}
                onChange={setEquipment}
                disabled={action.busy}
              />
            )}
            <div className="grid gap-2">
              <Label htmlFor={id}>Senha atual da sua conta</Label>
              <Input
                id={id}
                className={vaultInputClass}
                type="password"
                autoComplete="current-password"
                required
                maxLength={vaultCurrentPasswordMax}
                value={currentPassword}
                readOnly={action.busy}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </div>
            <VaultActionError>{error}</VaultActionError>
            {actions}
          </form>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <AlertDialog open onOpenChange={onOpenChange}>
      <AlertDialogContent
        onCloseAutoFocus={restoreFocus}
        onEscapeKeyDown={(event) => {
          if (action.isBusy()) event.preventDefault();
        }}
        className="rounded-lg motion-reduce:animate-none"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{text.title}</AlertDialogTitle>
          <AlertDialogDescription>{text.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <form className="grid gap-4" onSubmit={confirm}>
          <p className="break-words rounded-md border bg-muted/25 p-3 text-sm font-medium">
            {entry.title}
          </p>
          <VaultActionError>{error}</VaultActionError>
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialogCancel type="button" className={vaultButtonClass} disabled={action.busy}>
              Cancelar
            </AlertDialogCancel>
            <Button
              type="submit"
              variant={intent === "delete" ? "destructive" : "default"}
              className={vaultButtonClass}
              disabled={action.busy}
            >
              {action.busy ? text.busy : text.confirm}
            </Button>
          </div>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
