import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound } from "lucide-react";
import { useId, useState, type ComponentProps } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { backendClient } from "@/lib/backend-client";
import { cn } from "@/lib/utils";
import { useVaultAction } from "./use-vault-action";
import {
  VaultActionError,
  VaultFieldset,
  VaultOptionSelect,
  vaultButtonClass,
  vaultInputClass,
} from "./vault-controls";
import {
  generateVaultPassword,
  protectedUpdate,
  vaultCategories,
  vaultCurrentPasswordMax,
  vaultErrorMessage,
  vaultFieldLabels,
  vaultFields,
  type VaultCharacterGroup,
  type VaultEntry,
  type VaultOption,
  type VaultScope,
} from "./vault-model";

const tagsFrom = (value: string) => [
  ...new Set(
    value
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
  ),
];

const editSchema = z.object({
  title: z.string().trim().min(1, "Informe o título.").max(160),
  category: z.enum(vaultCategoriesKeys()),
  address: z.string().trim().max(512),
  port: z
    .string()
    .refine(
      (value) =>
        value === "" || (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535),
      "Informe uma porta entre 1 e 65535.",
    ),
  tags: z.string().refine((value) => {
    const tags = tagsFrom(value);
    return tags.length <= 20 && tags.every((tag) => tag.length <= 40);
  }, "Use até 20 tags com até 40 caracteres cada."),
  expiresAt: z
    .string()
    .refine(
      (value) => value === "" || z.iso.date().safeParse(value).success,
      "Informe uma data válida.",
    ),
  login: z.string().max(2048),
  secret: z.string().max(2048),
  notes: z.string().max(12000),
  removals: z.object({
    login: z.boolean().optional(),
    secret: z.boolean().optional(),
    notes: z.boolean().optional(),
  }),
  currentPassword: z.string().max(vaultCurrentPasswordMax).optional(),
});

function vaultCategoriesKeys() {
  return Object.keys(vaultCategories) as (keyof typeof vaultCategories)[];
}

type VaultEditDraft = z.infer<typeof editSchema>;
type Metadata = {
  title: string;
  category: VaultEditDraft["category"];
  address: string | null;
  port: number | null;
  tags: string[];
  expiresAt: string | null;
  equipmentId: string | null;
};
type EditProps = {
  entry?: VaultEntry;
  scope: VaultScope;
  contextLabels: { company?: string; equipment?: string };
  canUseEquipment: boolean;
  queryScope: readonly string[];
  onClose: () => void;
  restoreFocus: (event: Event) => void;
  onSuccess: (message: string) => void;
  onRefresh: () => void;
};

const groups: { key: VaultCharacterGroup; label: string }[] = [
  { key: "lower", label: "Minúsculas" },
  { key: "upper", label: "Maiúsculas" },
  { key: "numbers", label: "Números" },
  { key: "symbols", label: "Símbolos" },
];

function PasswordGenerator({
  disabled,
  onGenerate,
}: {
  disabled: boolean;
  onGenerate: (value: string) => void;
}) {
  const id = useId();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [length, setLength] = useState("24");
  const [selected, setSelected] = useState<VaultCharacterGroup[]>(groups.map(({ key }) => key));
  const [status, setStatus] = useState("");
  const [failed, setFailed] = useState(false);
  const valid =
    Number.isInteger(Number(length)) &&
    Number(length) >= 8 &&
    Number(length) <= 128 &&
    selected.length > 0;

  function generate() {
    try {
      onGenerate(generateVaultPassword(Number(length), selected));
      setFailed(false);
      setStatus("Senha gerada e preenchida no campo protegido.");
    } catch {
      setFailed(true);
      setStatus("Não foi possível gerar a senha neste navegador.");
    }
  }

  return (
    <div className="grid gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        className={`justify-self-start ${vaultButtonClass}`}
        disabled={disabled}
        aria-expanded={optionsOpen}
        aria-controls={id}
        onClick={() => setOptionsOpen(!optionsOpen)}
      >
        <KeyRound aria-hidden="true" />
        Gerador de senhas
      </Button>
      {optionsOpen && (
        <div id={id} className="grid gap-3 rounded-md border p-3">
          <div className="grid gap-2">
            <Label htmlFor={`${id}-length`}>Comprimento (8 a 128)</Label>
            <Input
              id={`${id}-length`}
              className={`${vaultInputClass} max-w-28`}
              type="text"
              inputMode="numeric"
              maxLength={3}
              disabled={disabled}
              value={length}
              onChange={(event) => setLength(event.target.value)}
            />
          </div>
          <fieldset className="grid grid-cols-2 gap-1">
            <legend className="text-sm font-medium">Grupos de caracteres</legend>
            {groups.map(({ key, label }) => (
              <label
                className="flex min-h-11 cursor-pointer items-center gap-2 text-sm sm:min-h-8"
                key={key}
              >
                <input
                  className="size-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring"
                  type="checkbox"
                  checked={selected.includes(key)}
                  disabled={disabled}
                  onChange={(event) =>
                    setSelected(
                      event.target.checked
                        ? [...selected, key]
                        : selected.filter((group) => group !== key),
                    )
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
          <Button
            type="button"
            size="sm"
            className={`justify-self-start ${vaultButtonClass}`}
            disabled={!valid || disabled}
            onClick={generate}
          >
            Preencher senha gerada
          </Button>
          {status && (
            <p
              role={failed ? "alert" : "status"}
              className={failed ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            >
              {status}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function VaultEntryText({
  label,
  error,
  className,
  ...props
}: ComponentProps<typeof Input> & { label: string; error?: string }) {
  const id = useId();
  return (
    <div className={cn("grid content-start gap-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        {...props}
        id={id}
        className={vaultInputClass}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function VaultEditDialog({
  entry,
  scope,
  contextLabels,
  canUseEquipment,
  queryScope,
  onClose,
  restoreFocus,
  onSuccess,
  onRefresh,
}: EditProps) {
  const id = useId();
  const action = useVaultAction(onClose);
  const [error, setError] = useState<string | null>(null);
  // Keep the creation identity through retries after a lost response.
  const [requestId] = useState(() => (entry ? undefined : crypto.randomUUID()));
  const [company, setCompany] = useState<VaultOption | null>(null);
  const [equipment, setEquipment] = useState<VaultOption | null>(
    entry?.equipment_id
      ? { id: entry.equipment_id, name: entry.equipment_name ?? "Equipamento vinculado" }
      : null,
  );
  const companyId = entry?.company_id ?? scope.companyId ?? company?.id;
  const form = useForm<VaultEditDraft>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      title: entry?.title ?? "",
      category: entry?.category ?? "other",
      address: entry?.address ?? "",
      port: entry?.port?.toString() ?? "",
      tags: entry?.tags.join(", ") ?? "",
      expiresAt: entry?.expires_at?.slice(0, 10) ?? "",
      login: "",
      secret: "",
      notes: "",
      removals: {},
      currentPassword: "",
    },
  });
  const [login, secret, notes, removals] = useWatch({
    control: form.control,
    name: ["login", "secret", "notes", "removals"],
  });
  const requiresPassword =
    !entry ||
    Object.keys(protectedUpdate({ login, secret, notes, removals }, entry).patch).length > 0;
  const { errors } = form.formState;

  function dismiss() {
    if (action.isBusy()) return;
    action.cancel();
    form.reset();
    onClose();
  }

  async function save(draft: VaultEditDraft) {
    if (action.isBusy()) return;
    setError(null);
    const { valid, patch } = protectedUpdate(draft, entry);
    if (!valid) {
      setError("Mantenha pelo menos uma senha, um segredo ou uma nota na credencial.");
      return;
    }
    if (!companyId) {
      setError("Selecione o cliente da credencial.");
      return;
    }
    if (requiresPassword && !draft.currentPassword) {
      form.setError(
        "currentPassword",
        { message: "Informe a senha atual da sua conta." },
        { shouldFocus: true },
      );
      return;
    }
    const data: Metadata = {
      title: draft.title,
      category: draft.category,
      address: draft.address || null,
      port: draft.port ? Number(draft.port) : null,
      tags: tagsFrom(draft.tags),
      expiresAt: draft.expiresAt || null,
      equipmentId: entry
        ? (equipment?.id ?? entry.equipment_id)
        : (scope.equipmentId ?? equipment?.id ?? null),
    };
    const changed = entry
      ? {
          title: data.title === entry.title ? undefined : data.title,
          category: data.category === entry.category ? undefined : data.category,
          address: data.address === entry.address ? undefined : data.address,
          port: data.port === entry.port ? undefined : data.port,
          tags: JSON.stringify(data.tags) === JSON.stringify(entry.tags) ? undefined : data.tags,
          expiresAt:
            data.expiresAt === (entry.expires_at?.slice(0, 10) ?? null)
              ? undefined
              : data.expiresAt,
          equipmentId: data.equipmentId === entry.equipment_id ? undefined : data.equipmentId,
        }
      : data;
    if (
      entry &&
      !Object.values(changed).some((value) => value !== undefined) &&
      !Object.keys(patch).length
    ) {
      onClose();
      return;
    }
    const pending = action.start();
    if (!pending) return;
    try {
      const payload = {
        ...changed,
        ...patch,
        currentPassword: requiresPassword ? draft.currentPassword : undefined,
        ticketId: scope.ticketId,
      };
      const request = entry
        ? backendClient.patch(`/vault/entries/${entry.id}`, { ...payload, version: entry.version })
        : backendClient.post("/vault/entries", { ...payload, companyId, requestId });
      form.resetField("currentPassword");
      await request;
      if (pending.isCurrent())
        onSuccess(entry ? "Credencial atualizada." : "Credencial cadastrada.");
      else if (pending.isSameIdentity()) onRefresh();
    } catch (failure) {
      if (pending.isCurrent()) {
        onRefresh();
        setError(vaultErrorMessage(failure, "Não foi possível salvar a credencial."));
      }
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
        onBeforeMinimize={() => {
          if (action.isBusy()) return false;
          form.resetField("currentPassword");
          return true;
        }}
        onCloseAutoFocus={restoreFocus}
        onEscapeKeyDown={(event) => {
          if (action.isBusy()) event.preventDefault();
        }}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-5xl"
      >
        <DialogHeader>
          <DialogTitle>{entry ? "Editar credencial" : "Nova credencial"}</DialogTitle>
          <DialogDescription>
            {entry
              ? "Campos protegidos em branco preservam o conteúdo atual."
              : "Informe uma senha, um segredo ou uma nota para guardar no cofre."}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={form.handleSubmit(save)}>
          <VaultFieldset label="Vínculo" className="sm:grid-cols-2">
            {entry || scope.companyId ? (
              <div className="grid content-start gap-2">
                <Label htmlFor={`${id}-company`}>Cliente</Label>
                <Input
                  className={vaultInputClass}
                  id={`${id}-company`}
                  readOnly
                  value={entry?.company_name ?? contextLabels.company ?? "Cliente do contexto"}
                />
              </div>
            ) : (
              <VaultOptionSelect
                kind="companies"
                label="Cliente"
                emptyLabel="Selecione o cliente"
                queryScope={queryScope}
                value={company}
                onChange={(next) => {
                  setCompany(next);
                  setEquipment(null);
                }}
                required
                disabled={action.busy}
              />
            )}
            {scope.equipmentId ? (
              <div className="grid content-start gap-2">
                <Label htmlFor={`${id}-equipment`}>Equipamento</Label>
                <Input
                  className={vaultInputClass}
                  id={`${id}-equipment`}
                  readOnly
                  value={
                    entry?.equipment_name ?? contextLabels.equipment ?? "Equipamento do contexto"
                  }
                />
              </div>
            ) : (
              canUseEquipment && (
                <VaultOptionSelect
                  key={companyId}
                  kind="equipments"
                  label="Equipamento"
                  emptyLabel={
                    companyId
                      ? entry?.equipment_id
                        ? "Selecione um equipamento"
                        : "Sem equipamento"
                      : "Selecione o cliente primeiro"
                  }
                  queryScope={queryScope}
                  companyId={companyId}
                  ticketId={scope.ticketId}
                  value={equipment}
                  onChange={setEquipment}
                  disabled={action.busy}
                  required={!!entry?.equipment_id}
                />
              )
            )}
          </VaultFieldset>
          <VaultFieldset label="Identificação" className="sm:grid-cols-2 lg:grid-cols-4">
            <VaultEntryText
              label="Título"
              className="lg:col-span-2"
              autoComplete="off"
              required
              maxLength={160}
              error={errors.title?.message}
              {...form.register("title")}
            />
            <div className="grid content-start gap-2 lg:col-span-2">
              <Label htmlFor={`${id}-category`}>Categoria</Label>
              <Controller
                control={form.control}
                name="category"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange} disabled={action.busy}>
                    <SelectTrigger
                      id={`${id}-category`}
                      ref={field.ref}
                      onBlur={field.onBlur}
                      className={vaultInputClass}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent aria-label="Selecionar categoria">
                      {Object.entries(vaultCategories).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            <VaultEntryText
              label="Endereço"
              className="lg:col-span-3"
              autoComplete="off"
              maxLength={512}
              error={errors.address?.message}
              {...form.register("address")}
            />
            <VaultEntryText
              label="Porta"
              inputMode="numeric"
              maxLength={5}
              error={errors.port?.message}
              {...form.register("port")}
            />
            <VaultEntryText
              label="Tags (separadas por vírgula)"
              className="lg:col-span-2"
              autoComplete="off"
              maxLength={840}
              error={errors.tags?.message}
              {...form.register("tags")}
            />
            <VaultEntryText
              label="Data de expiração"
              className="lg:col-span-2"
              type="date"
              error={errors.expiresAt?.message}
              {...form.register("expiresAt")}
            />
          </VaultFieldset>
          <VaultFieldset label="Campos protegidos" className="sm:grid-cols-2">
            {vaultFields.map((field) => {
              const label = vaultFieldLabels[field];
              return (
                <div
                  key={field}
                  className={cn("grid content-start gap-2", field === "notes" && "sm:col-span-2")}
                >
                  {field === "notes" ? (
                    <div className="grid gap-2">
                      <Label htmlFor={`${id}-notes`}>{label}</Label>
                      <Textarea
                        id={`${id}-notes`}
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={12000}
                        disabled={removals.notes}
                        aria-invalid={!!errors.notes}
                        {...form.register("notes")}
                      />
                    </div>
                  ) : (
                    <VaultEntryText
                      label={label}
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      maxLength={2048}
                      error={errors[field]?.message}
                      disabled={removals[field]}
                      {...form.register(field)}
                    />
                  )}
                  {entry?.[`has_${field}`] && (
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm sm:min-h-8">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring"
                        {...form.register(`removals.${field}`)}
                      />
                      Remover {label.toLocaleLowerCase("pt-BR")} atual
                    </label>
                  )}
                  {field === "secret" && (
                    <PasswordGenerator
                      disabled={action.busy || !!removals.secret}
                      onGenerate={(value) => form.setValue("secret", value, { shouldDirty: true })}
                    />
                  )}
                </div>
              );
            })}
          </VaultFieldset>
          {requiresPassword && (
            <VaultEntryText
              label="Senha atual da sua conta"
              className="sm:max-w-sm"
              type="password"
              autoComplete="current-password"
              maxLength={vaultCurrentPasswordMax}
              required
              error={errors.currentPassword?.message}
              {...form.register("currentPassword", { shouldUnregister: true })}
            />
          )}
          <VaultActionError>{error}</VaultActionError>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              className={vaultButtonClass}
              onClick={dismiss}
              disabled={action.busy}
            >
              Cancelar
            </Button>
            <Button type="submit" className={vaultButtonClass} disabled={action.busy}>
              {action.busy ? "Salvando…" : "Salvar credencial"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
