import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { format, parseISO } from "date-fns";
import { Copy, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { toast } from "sonner";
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
import { VaultActionError, vaultButtonClass, vaultInputClass } from "./vault-controls";
import {
  vaultCategories,
  vaultCurrentPasswordMax,
  vaultErrorMessage,
  vaultFieldLabels,
  vaultFields,
  type VaultEntry,
  type VaultField,
} from "./vault-model";

type Intent = { action: "reveal" | "copy"; field: VaultField };
const revealTime = 30_000;

export function VaultAccessDialog({
  entry,
  allowReveal,
  ticketId,
  onClose,
  restoreFocus,
  onActivity,
}: {
  entry: VaultEntry;
  allowReveal: boolean;
  ticketId?: string;
  onClose: () => void;
  restoreFocus: (event: Event) => void;
  onActivity: () => void;
}) {
  const id = useId();
  const [intent, setIntent] = useState<Intent | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [disclosure, setDisclosure] = useState<{
    action: "reveal" | "copy";
    field: VaultField;
    value: string;
    expires: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const action = useVaultAction(onClose);
  const input = useRef<HTMLInputElement>(null);
  const clipboardButton = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLButtonElement>(null);
  const restoreOrigin = useRef(false);
  const { cancel } = action;

  useLayoutEffect(() => {
    if (intent) input.current?.focus();
    else if (disclosure?.action === "copy") clipboardButton.current?.focus();
    else if (restoreOrigin.current) {
      restoreOrigin.current = false;
      origin.current?.focus();
    }
  }, [intent, disclosure]);

  useEffect(() => {
    if (!disclosure) return;
    const timer = window.setTimeout(
      () => {
        if (document.activeElement === clipboardButton.current) restoreOrigin.current = true;
        setDisclosure(null);
      },
      Math.max(0, disclosure.expires - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [disclosure]);

  useLayoutEffect(() => {
    function clearOnBlur() {
      cancel();
      setDisclosure(null);
      setCurrentPassword("");
      setIntent(null);
    }
    function onVisibilityChange() {
      if (document.hidden) clearOnBlur();
    }
    window.addEventListener("blur", clearOnBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", clearOnBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [cancel]);

  function begin(next: Intent, trigger: HTMLButtonElement) {
    origin.current = trigger;
    setDisclosure(null);
    setError(null);
    setIntent(next);
    setCurrentPassword("");
  }

  function cancelIntent() {
    action.cancel();
    restoreOrigin.current = true;
    setCurrentPassword("");
    setIntent(null);
    setError(null);
  }

  function dismiss() {
    cancel();
    setDisclosure(null);
    setCurrentPassword("");
    onClose();
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowReveal || !intent || !currentPassword) return;
    const pending = action.start();
    if (!pending) return;
    setError(null);
    try {
      const request = backendClient.post<{ value: string }>(
        `/vault/entries/${entry.id}/${intent.action}`,
        {
          version: entry.version,
          field: intent.field,
          currentPassword,
          ticketId,
        },
      );
      setCurrentPassword("");
      const { value } = await request;
      if (!pending.isCurrent()) return;
      onActivity();
      const expires = Date.now() + revealTime;
      if (intent.action === "copy") {
        try {
          await navigator.clipboard.writeText(value);
          if (pending.isCurrent())
            toast.success("Copiado. Limpe a área de transferência após usar.");
        } catch {
          if (pending.isCurrent()) {
            setDisclosure({ ...intent, value, expires });
            setIntent(null);
          }
          return;
        }
      } else {
        setDisclosure({ ...intent, value, expires });
      }
      if (!pending.isCurrent()) return;
      restoreOrigin.current = true;
      setIntent(null);
    } catch (failure) {
      if (!pending.isCurrent()) return;
      onActivity();
      setError(vaultErrorMessage(failure, "Não foi possível acessar este campo."));
      input.current?.focus();
    } finally {
      pending.finish();
    }
  }

  async function copyNow() {
    if (!allowReveal || disclosure?.action !== "copy" || disclosure.expires <= Date.now()) return;
    const pending = action.start();
    if (!pending) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(disclosure.value);
      if (!pending.isCurrent()) return;
      toast.success("Copiado. Limpe a área de transferência após usar.");
      restoreOrigin.current = true;
      setDisclosure(null);
    } catch {
      if (pending.isCurrent())
        setError("O navegador não permitiu copiar para a área de transferência.");
    } finally {
      pending.finish();
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        windowControls={false}
        showCloseButton={false}
        onCloseAutoFocus={restoreFocus}
        className="rounded-lg motion-reduce:animate-none"
      >
        <DialogHeader>
          <DialogTitle className="break-words border-0 bg-transparent p-0 text-xl font-semibold tracking-tight normal-case text-foreground">
            {entry.title}
          </DialogTitle>
          <DialogDescription>Dados da credencial e acesso aos campos protegidos.</DialogDescription>
        </DialogHeader>
        <dl className="grid gap-2 rounded-md border bg-muted/25 p-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Cliente</dt>
            <dd className="break-words">{entry.company_name ?? "Cliente do registro"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Equipamento</dt>
            <dd className="break-words">{entry.equipment_name ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Endereço</dt>
            <dd className="break-words">{entry.address || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Porta</dt>
            <dd className="tabular-nums">{entry.port ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Categoria</dt>
            <dd>{vaultCategories[entry.category]}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Expiração</dt>
            <dd className="tabular-nums">
              {entry.expires_at
                ? format(parseISO(entry.expires_at.slice(0, 10)), "dd/MM/yyyy")
                : "Sem expiração"}
            </dd>
          </div>
          {entry.tags.length > 0 && (
            <div className="sm:col-span-2">
              <dt className="text-xs text-muted-foreground">Tags</dt>
              <dd className="break-words">{entry.tags.join(", ")}</dd>
            </div>
          )}
        </dl>
        <ul className="divide-y rounded-md border">
          {vaultFields.map((field) => {
            const present = entry[`has_${field}`];
            const active =
              allowReveal &&
              disclosure?.action === "reveal" &&
              disclosure.field === field &&
              disclosure.expires > Date.now();
            return (
              <li className="grid gap-2 p-3" key={field}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold">{vaultFieldLabels[field]}</span>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      {present && !active && <LockKeyhole className="size-3" aria-hidden="true" />}
                      {active ? "Visível por até 30 segundos" : present ? "Oculto" : "Sem conteúdo"}
                    </span>
                  </div>
                  {allowReveal && present && (
                    <div className="flex flex-wrap gap-1">
                      <Button
                        variant="outline"
                        type="button"
                        size="sm"
                        className={vaultButtonClass}
                        aria-label={`${active ? "Ocultar" : "Revelar"} ${vaultFieldLabels[field]}`}
                        disabled={action.busy}
                        onClick={(event) =>
                          active
                            ? setDisclosure(null)
                            : begin({ action: "reveal", field }, event.currentTarget)
                        }
                      >
                        {active ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                        {active ? "Ocultar" : "Revelar"}
                      </Button>
                      <Button
                        variant="outline"
                        type="button"
                        size="sm"
                        className={vaultButtonClass}
                        aria-label={`Copiar ${vaultFieldLabels[field]}`}
                        disabled={action.busy}
                        onClick={(event) => begin({ action: "copy", field }, event.currentTarget)}
                      >
                        <Copy aria-hidden="true" />
                        Copiar
                      </Button>
                    </div>
                  )}
                </div>
                {active && (
                  <p className="select-text whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono text-sm">
                    {disclosure.value}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        {allowReveal && disclosure?.action === "copy" && disclosure.expires > Date.now() && (
          <div className="grid gap-2 rounded-md border p-3">
            <p role="status" className="text-sm text-muted-foreground">
              Use o botão para concluir a cópia em até 30 segundos.
            </p>
            <Button
              type="button"
              ref={clipboardButton}
              className={`justify-self-start ${vaultButtonClass}`}
              disabled={action.busy}
              onClick={() => void copyNow()}
            >
              <Copy aria-hidden="true" />
              Copiar agora
            </Button>
            <VaultActionError>{error}</VaultActionError>
          </div>
        )}
        {allowReveal && intent && (
          <form className="grid gap-3 rounded-md border p-3" onSubmit={confirm}>
            <p className="text-sm font-semibold">
              {intent.action === "reveal" ? "Revelar" : "Copiar"}{" "}
              {vaultFieldLabels[intent.field].toLocaleLowerCase("pt-BR")}
            </p>
            <div className="grid gap-2">
              <Label htmlFor={id}>Senha atual da sua conta</Label>
              <Input
                id={id}
                ref={input}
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
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className={vaultButtonClass}
                onClick={cancelIntent}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                className={vaultButtonClass}
                disabled={!currentPassword || action.busy}
              >
                {action.busy ? "Confirmando…" : "Confirmar"}
              </Button>
            </div>
          </form>
        )}
        <div className="flex justify-end">
          <Button type="button" variant="outline" className={vaultButtonClass} onClick={dismiss}>
            Fechar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
