import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { format, parseISO } from "date-fns";
import { Copy, Download, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { BackendHttpError, backendClient } from "@/lib/backend-client";
import { getToken } from "@/lib/session";
import { useVaultAction } from "./use-vault-action";
import { VaultActionError, vaultButtonClass, vaultInputClass } from "./vault-controls";
import {
  vaultCategories,
  vaultCurrentPasswordMax,
  vaultEntryEndpoints,
  vaultEntryEquipments,
  vaultEntryProtectedFields,
  vaultErrorMessage,
  type VaultEntry,
  type VaultAttachment,
  type VaultFieldRef,
} from "./vault-model";
import { VaultProtectedInput } from "./vault-protected-input";
import { vaultAttributeKeys, vaultAttributeLabels, vaultTypeLabel } from "./vault-credential-types";

type Intent = { action: "reveal" | "copy"; field: VaultFieldRef };
type Disclosure = Intent & { value: string; expiresAt: number };
type ViewGrant = { entryId: string; viewToken: string; session: string; expiresAt: number };
type OpenResult = { entry: VaultEntry; viewToken: string; expiresIn: number };

const revealTime = 30_000;
const defaultGrantSeconds = 300;
const expiredMessage =
  "O acesso expirou. Confirme a senha atual para abrir a credencial novamente.";
const changedMessage = "A credencial mudou. Feche esta janela e abra o registro atualizado.";
const unavailableMessage =
  "O acesso à credencial ficou indisponível. Confirme a sua senha novamente.";

function closeGrant({ entryId, viewToken, session }: ViewGrant) {
  if (getToken() === session) {
    void backendClient.post(`/vault/entries/${entryId}/close`, { viewToken }).catch(() => {});
  }
}

type VaultAccessDialogProps = {
  entry: VaultEntry;
  allowReveal: boolean;
  ticketId?: string;
  equipmentId?: string;
  onClose: () => void;
  restoreFocus: (event: Event) => void;
  onActivity: () => void;
  onAuthorizedForEdit?: (entry: VaultEntry) => void;
};

export function VaultAccessDialog(props: VaultAccessDialogProps) {
  const key = JSON.stringify([
    props.entry.id,
    props.entry.version,
    props.ticketId,
    props.equipmentId,
    Boolean(props.onAuthorizedForEdit),
  ]);
  return <VaultAccessDialogSession key={key} {...props} />;
}

function VaultAccessDialogSession({
  entry,
  allowReveal,
  ticketId,
  equipmentId,
  onClose,
  restoreFocus,
  onActivity,
  onAuthorizedForEdit,
}: VaultAccessDialogProps) {
  const id = useId();
  const [currentPassword, setCurrentPassword] = useState("");
  const [details, setDetails] = useState<VaultEntry | null>(null);
  const [disclosure, setDisclosure] = useState<Disclosure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const grant = useRef<ViewGrant | null>(null);
  const canReveal = useRef(allowReveal);
  const input = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const clipboardButton = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLButtonElement>(null);

  const discardGrant = useCallback(() => {
    const previous = grant.current;
    grant.current = null;
    if (previous) closeGrant(previous);
  }, []);

  function dismiss() {
    cancel();
    discardGrant();
    setDetails(null);
    setDisclosure(null);
    setCurrentPassword("");
    onClose();
  }

  const action = useVaultAction(dismiss);
  const { cancel } = action;

  const returnToConfirmation = useCallback(
    (message: string, changed = false) => {
      cancel();
      discardGrant();
      setDetails(null);
      setDisclosure(null);
      setCurrentPassword("");
      setError(message);
      setUnavailable(changed);
    },
    [cancel, discardGrant],
  );

  useLayoutEffect(() => discardGrant, [discardGrant]);

  useLayoutEffect(() => {
    canReveal.current = allowReveal;
    if (!allowReveal && grant.current) {
      cancel();
      setDisclosure(null);
    }
  }, [allowReveal, cancel]);

  useLayoutEffect(() => {
    if (details) title.current?.focus();
    else if (unavailable) closeButton.current?.focus();
    else input.current?.focus();
  }, [details, unavailable]);

  useLayoutEffect(() => {
    if (action.busy) return;
    if (disclosure?.action === "copy") clipboardButton.current?.focus();
    else if (origin.current) {
      origin.current.focus();
      origin.current = null;
    }
  }, [action.busy, disclosure]);

  useEffect(() => {
    if (!disclosure) return;
    const timeout = window.setTimeout(
      () => setDisclosure(null),
      Math.max(0, disclosure.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [disclosure]);

  useEffect(() => {
    const active = grant.current;
    if (!details || !active) return;
    const timeout = window.setTimeout(
      () => {
        if (grant.current === active) returnToConfirmation(expiredMessage);
      },
      Math.max(0, active.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [details, returnToConfirmation]);

  useLayoutEffect(() => {
    function checkGrantExpiry() {
      const active = grant.current;
      if (active && active.expiresAt <= Date.now()) returnToConfirmation(expiredMessage);
    }
    function clearOnBlur() {
      cancel();
      setDisclosure(null);
      setCurrentPassword("");
    }
    function onVisibilityChange() {
      if (document.hidden) clearOnBlur();
      else checkGrantExpiry();
    }
    window.addEventListener("blur", clearOnBlur);
    window.addEventListener("focus", checkGrantExpiry);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", clearOnBlur);
      window.removeEventListener("focus", checkGrantExpiry);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [cancel, returnToConfirmation]);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const session = getToken();
    if (!session || !currentPassword || unavailable || document.hidden) return;
    const pending = action.start();
    if (!pending) return;
    const requestedAt = Date.now();
    setError(null);
    setCurrentPassword("");
    try {
      const opened = await backendClient.post<OpenResult>(`/vault/entries/${entry.id}/open`, {
        version: entry.version,
        currentPassword,
        ticketId,
        equipmentId,
      });
      const expiresIn = opened?.expiresIn ?? defaultGrantSeconds;
      const next = opened?.viewToken
        ? {
            entryId: entry.id,
            viewToken: opened.viewToken,
            session,
            expiresAt: requestedAt + expiresIn * 1000,
          }
        : null;
      if (!pending.isCurrent() || document.hidden) {
        if (next) closeGrant(next);
        return;
      }
      if (!next || opened.entry?.id !== entry.id || !Number.isFinite(expiresIn) || expiresIn <= 0) {
        if (next) closeGrant(next);
        setError("Não foi possível abrir esta credencial.");
        return;
      }
      if (next.expiresAt <= Date.now()) {
        closeGrant(next);
        setError(expiredMessage);
        return;
      }
      onActivity();
      if (!pending.isCurrent()) {
        closeGrant(next);
        return;
      }
      if (onAuthorizedForEdit) {
        closeGrant(next);
        onAuthorizedForEdit(opened.entry);
        return;
      }
      grant.current = next;
      setDetails(opened.entry);
    } catch (failure) {
      if (!pending.isCurrent()) return;
      onActivity();
      if (failure instanceof BackendHttpError && failure.status === 409) {
        returnToConfirmation(changedMessage, true);
      } else {
        setError(vaultErrorMessage(failure, "Não foi possível abrir esta credencial."));
        input.current?.focus();
      }
    } finally {
      pending.finish();
    }
  }

  function grantForDisclosure() {
    const active = grant.current;
    if (!allowReveal || !active || document.hidden) return null;
    if (active.expiresAt <= Date.now()) {
      returnToConfirmation(expiredMessage);
      return null;
    }
    return active;
  }

  function canApplyDisclosure(active: ViewGrant, isCurrent: () => boolean) {
    return (
      isCurrent() &&
      grant.current === active &&
      active.expiresAt > Date.now() &&
      canReveal.current &&
      !document.hidden
    );
  }

  async function disclose(intent: Intent, trigger: HTMLButtonElement) {
    const active = grantForDisclosure();
    if (
      !active ||
      !details ||
      !vaultEntryProtectedFields(details).some(
        (field) => field.ref === intent.field && field.present,
      )
    )
      return;
    const pending = action.start();
    if (!pending) return;
    origin.current = trigger;
    setDisclosure(null);
    setError(null);
    try {
      const { value } = await backendClient.post<{ value: string }>(
        `/vault/entries/${details.id}/${intent.action}`,
        { field: intent.field, version: details.version, viewToken: active.viewToken, ticketId },
      );
      if (!canApplyDisclosure(active, pending.isCurrent)) return;
      onActivity();
      const expiresAt = Math.min(Date.now() + revealTime, active.expiresAt);
      if (intent.action === "reveal") {
        setDisclosure({ ...intent, value, expiresAt });
        return;
      }
      if (!canApplyDisclosure(active, pending.isCurrent)) return;
      try {
        await navigator.clipboard.writeText(value);
        if (canApplyDisclosure(active, pending.isCurrent))
          toast.success("Copiado. Limpe a área de transferência após usar.");
      } catch {
        if (canApplyDisclosure(active, pending.isCurrent) && expiresAt > Date.now())
          setDisclosure({ ...intent, value, expiresAt });
      }
    } catch (failure) {
      if (!canApplyDisclosure(active, pending.isCurrent)) return;
      onActivity();
      if (failure instanceof BackendHttpError && failure.status === 409) {
        returnToConfirmation(changedMessage, true);
      } else if (failure instanceof BackendHttpError && [401, 403, 404].includes(failure.status)) {
        returnToConfirmation(unavailableMessage);
      } else {
        setError(vaultErrorMessage(failure, "Não foi possível acessar este campo."));
      }
    } finally {
      pending.finish();
    }
  }

  async function copyNow() {
    const active = grantForDisclosure();
    if (!active || disclosure?.action !== "copy" || disclosure.expiresAt <= Date.now()) return;
    const pending = action.start();
    if (!pending) return;
    setError(null);
    try {
      if (!canApplyDisclosure(active, pending.isCurrent)) return;
      await navigator.clipboard.writeText(disclosure.value);
      if (!canApplyDisclosure(active, pending.isCurrent)) return;
      toast.success("Copiado. Limpe a área de transferência após usar.");
      setDisclosure(null);
    } catch {
      if (canApplyDisclosure(active, pending.isCurrent) && disclosure.expiresAt > Date.now())
        setError("O navegador não permitiu copiar para a área de transferência.");
    } finally {
      pending.finish();
    }
  }

  async function downloadAttachment(file: VaultAttachment) {
    const active = grantForDisclosure();
    if (!active || !details) return;
    const pending = action.start();
    if (!pending) return;
    setError(null);
    try {
      const blob = await backendClient.download(
        `/vault/entries/${details.id}/attachments/${file.id}/download`,
        { version: details.version, ticketId, viewToken: active.viewToken },
      );
      if (!canApplyDisclosure(active, pending.isCurrent)) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onActivity();
    } catch (failure) {
      if (!canApplyDisclosure(active, pending.isCurrent)) return;
      if (failure instanceof BackendHttpError && failure.status === 409) {
        returnToConfirmation(changedMessage, true);
      } else {
        setError(vaultErrorMessage(failure, "Não foi possível baixar o anexo."));
      }
    } finally {
      pending.finish();
    }
  }

  const visibleDisclosure =
    allowReveal && disclosure && disclosure.expiresAt > Date.now() ? disclosure : null;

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
          <DialogTitle
            ref={title}
            tabIndex={details ? -1 : undefined}
            className="break-words border-0 bg-transparent p-0 text-xl font-semibold tracking-tight normal-case text-foreground"
          >
            {details?.title ?? "Confirmar acesso à credencial"}
          </DialogTitle>
          <DialogDescription>
            {details
              ? "Dados da credencial e acesso aos campos protegidos."
              : unavailable
                ? "O registro precisa ser aberto novamente."
                : "Confirme a senha da sua conta para continuar."}
          </DialogDescription>
        </DialogHeader>
        {details ? (
          <>
            <VaultEntryDetails entry={details} />
            {!!details.attachments?.length && (
              <section className="grid gap-2" aria-label="Anexos">
                <h3 className="text-sm font-semibold">Anexos</h3>
                <ul className="divide-y rounded-md border">
                  {details.attachments.map((file) => (
                    <li
                      key={file.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-3"
                    >
                      <div className="min-w-0">
                        <p className="break-all text-sm font-medium">{file.filename}</p>
                        <p className="break-words text-xs text-muted-foreground">
                          {file.description}
                        </p>
                      </div>
                      {allowReveal && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={vaultButtonClass}
                          aria-label={`Baixar ${file.filename}`}
                          disabled={action.busy}
                          onClick={() => void downloadAttachment(file)}
                        >
                          <Download aria-hidden="true" /> Baixar
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <ul className="divide-y rounded-md border">
              {vaultEntryProtectedFields(details).map(
                ({ ref: field, present, label, expiresAt, rotatedAt }) => {
                  const active =
                    visibleDisclosure?.action === "reveal" && visibleDisclosure.field === field;
                  return (
                    <li className="grid gap-2 p-3" key={field}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="block text-sm font-semibold">{label}</span>
                          {expiresAt && (
                            <span className="block text-xs text-muted-foreground">
                              Expira em {format(parseISO(expiresAt), "dd/MM/yyyy")}
                            </span>
                          )}
                          {rotatedAt && (
                            <span className="block text-xs text-muted-foreground">
                              Valor atualizado em {format(parseISO(rotatedAt), "dd/MM/yyyy")}
                            </span>
                          )}
                          <span className="flex items-center gap-1 text-xs text-muted-foreground">
                            {present && !active && (
                              <LockKeyhole className="size-3" aria-hidden="true" />
                            )}
                            {active
                              ? "Visível por até 30 segundos"
                              : present
                                ? "Oculto"
                                : "Sem conteúdo"}
                          </span>
                        </div>
                        {allowReveal && present && (
                          <div className="flex flex-wrap gap-1">
                            <Button
                              variant="outline"
                              type="button"
                              size="sm"
                              className={vaultButtonClass}
                              aria-label={`${active ? "Ocultar" : "Revelar"} ${label}`}
                              disabled={action.busy}
                              onClick={(event) =>
                                active
                                  ? setDisclosure(null)
                                  : void disclose({ action: "reveal", field }, event.currentTarget)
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
                              aria-label={`Copiar ${label}`}
                              disabled={action.busy}
                              onClick={(event) =>
                                void disclose({ action: "copy", field }, event.currentTarget)
                              }
                            >
                              <Copy aria-hidden="true" />
                              Copiar
                            </Button>
                          </div>
                        )}
                      </div>
                      {active && (
                        <p className="select-text whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono text-sm">
                          {visibleDisclosure.value}
                        </p>
                      )}
                    </li>
                  );
                },
              )}
            </ul>
            {visibleDisclosure?.action === "copy" && (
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
              </div>
            )}
            <VaultActionError>{error}</VaultActionError>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                className={vaultButtonClass}
                onClick={dismiss}
              >
                Fechar
              </Button>
            </div>
          </>
        ) : unavailable ? (
          <>
            <VaultActionError>{error}</VaultActionError>
            <div className="flex justify-end">
              <Button
                ref={closeButton}
                type="button"
                variant="outline"
                className={vaultButtonClass}
                onClick={dismiss}
              >
                Fechar
              </Button>
            </div>
          </>
        ) : (
          <form className="grid gap-3" onSubmit={(event) => void confirm(event)}>
            <div className="grid gap-2">
              <Label htmlFor={id}>Senha atual da sua conta</Label>
              <VaultProtectedInput
                label="Senha atual da sua conta"
                id={id}
                ref={input}
                className={vaultInputClass}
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
                onClick={dismiss}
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
      </DialogContent>
    </Dialog>
  );
}

function VaultEntryDetails({ entry }: { entry: VaultEntry }) {
  const endpointHeading = useId();
  const endpoints = vaultEntryEndpoints(entry);
  const equipments = vaultEntryEquipments(entry);
  return (
    <>
      <dl className="grid gap-2 rounded-md border bg-muted/25 p-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">Cliente</dt>
          <dd className="break-words">{entry.company_name ?? "Cliente do registro"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Equipamentos vinculados</dt>
          <dd className="break-words">
            {equipments.length ? (
              <ul className="grid gap-1">
                {equipments.map(({ id, name }) => (
                  <li key={id}>
                    {name}
                    {id === entry.equipment_id && (
                      <span className="ml-2 text-xs font-medium text-muted-foreground">
                        Principal
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Categoria</dt>
          <dd>{vaultCategories[entry.category]}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Subcategoria</dt>
          <dd className="break-words">{entry.subcategory ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Tipo de credencial</dt>
          <dd className="break-words">{vaultTypeLabel(entry)}</dd>
        </div>
        {entry.purpose && (
          <div>
            <dt className="text-xs text-muted-foreground">Finalidade</dt>
            <dd className="break-words">{entry.purpose}</dd>
          </div>
        )}
        {vaultAttributeKeys.map(
          (key) =>
            entry.attributes?.[key] && (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{vaultAttributeLabels[key]}</dt>
                <dd className="break-words">{entry.attributes[key]}</dd>
              </div>
            ),
        )}
        <div>
          <dt className="text-xs text-muted-foreground">Expiração do registro</dt>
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
      <section aria-labelledby={endpointHeading} className="grid gap-2">
        <h3 id={endpointHeading} className="text-sm font-semibold">
          Endereços
        </h3>
        {endpoints.length > 0 ? (
          <ul className="divide-y rounded-md border">
            {endpoints.map((endpoint, index) => (
              <li key={index} className="grid gap-2 p-3">
                {endpoint.label && (
                  <span className="break-words font-semibold">{endpoint.label}</span>
                )}
                <dl className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <div>
                    <dt className="text-xs text-muted-foreground">Endereço</dt>
                    <dd className="break-words">{endpoint.address || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Porta</dt>
                    <dd className="tabular-nums">{endpoint.port ?? "—"}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum endereço cadastrado.</p>
        )}
      </section>
    </>
  );
}
