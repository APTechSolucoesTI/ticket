import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { useId, useRef, useState, type ComponentProps } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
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
  attachmentChanges,
  type VaultAttachmentDraft,
  generateVaultPassword,
  protectedUpdate,
  vaultCategories,
  vaultCurrentPasswordMax,
  vaultEndpointLimit,
  vaultEntryEndpoints,
  vaultEntryEquipments,
  vaultErrorMessage,
  vaultFieldLabels,
  vaultFields,
  vaultSubcategorySuggestions,
  type VaultCharacterGroup,
  type VaultEndpoint,
  type VaultEntry,
  type VaultOption,
  type VaultScope,
} from "./vault-model";
import { VaultProtectedInput, VaultProtectedTextarea } from "./vault-protected-input";
import { VaultEquipmentLinks } from "./vault-equipment-links";
import { initialVaultTypeDraft, prepareVaultTypeChange } from "./vault-credential-types";
import { VaultTypedProtectedFields, VaultTypeFields } from "./vault-typed-fields";
import { VaultAttachmentsEditor } from "./vault-attachments";

const tagsFrom = (value: string) => [
  ...new Set(
    value
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
  ),
];

const emptyEndpoint = { label: "", address: "", port: "" };
const endpointSchema = z
  .object({
    label: z.string().trim().max(80, "Use até 80 caracteres no rótulo."),
    address: z.string().trim().max(512, "Use até 512 caracteres no endereço."),
    port: z
      .string()
      .trim()
      .refine(
        (value) =>
          value === "" || (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535),
        "Informe uma porta entre 1 e 65535.",
      ),
  })
  .refine(({ label, address, port }) => !label || !!address || !!port, {
    path: ["address"],
    message: "Informe um endereço ou uma porta.",
  });

const editSchema = z.object({
  title: z.string().trim().min(1, "Informe o título.").max(160),
  category: z.enum(vaultCategoriesKeys()),
  subcategory: z.string().trim().max(80, "Use até 80 caracteres na subcategoria."),
  endpoints: z.array(endpointSchema).max(vaultEndpointLimit),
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
  subcategory: string | null;
  endpoints: VaultEndpoint[];
  tags: string[];
  expiresAt: string | null;
  equipmentId: string | null;
  equipmentIds?: string[];
};

function sameEndpoints(previous: VaultEndpoint[], next: VaultEndpoint[]) {
  return (
    previous.length === next.length &&
    previous.every((item, index) => {
      const endpoint = next[index];
      return (
        item.label === endpoint.label &&
        item.address === endpoint.address &&
        item.port === endpoint.port
      );
    })
  );
}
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
  type,
  protectedField = false,
  preventAutofill = false,
  description,
  ...props
}: ComponentProps<typeof Input> & {
  label: string;
  error?: string;
  protectedField?: boolean;
  preventAutofill?: boolean;
  description?: string;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const inputProps = {
    ...props,
    id,
    className: vaultInputClass,
    "aria-invalid": !!error,
    "aria-describedby": error ? `${id}-error` : description ? `${id}-description` : undefined,
  };
  return (
    <div className={cn("grid content-start gap-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      {protectedField ? (
        <VaultProtectedInput {...inputProps} label={label} />
      ) : (
        <Input
          {...inputProps}
          type={type}
          readOnly={props.readOnly || (preventAutofill && !editing)}
          onFocus={(event) => {
            if (preventAutofill) setEditing(true);
            props.onFocus?.(event);
          }}
          onPointerDown={(event) => {
            if (preventAutofill) setEditing(true);
            props.onPointerDown?.(event);
          }}
          onBlur={(event) => {
            if (preventAutofill) setEditing(false);
            props.onBlur?.(event);
          }}
        />
      )}
      {description && !error && (
        <p id={`${id}-description`} className="text-xs text-muted-foreground">
          {description}
        </p>
      )}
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
  const [typeDraft, setTypeDraft] = useState(() => initialVaultTypeDraft(entry));
  const [attachments, setAttachments] = useState<VaultAttachmentDraft[]>(entry?.attachments ?? []);
  const attachmentDraft = attachmentChanges(attachments, entry?.attachments ?? []);
  const savedFields = entry?.custom_fields ?? [];
  const existingEquipments = entry ? vaultEntryEquipments(entry) : [];
  const [equipments, setEquipments] = useState<VaultOption[]>(() =>
    entry
      ? existingEquipments
      : scope.equipmentId
        ? [{ id: scope.equipmentId, name: contextLabels.equipment ?? "Equipamento do contexto" }]
        : [],
  );
  const companyId = entry?.company_id ?? scope.companyId ?? company?.id;
  const currentEndpoints = entry ? vaultEntryEndpoints(entry) : [];
  const addEndpointButton = useRef<HTMLButtonElement>(null);
  const subcategoryDrafts = useRef(new Map<string, string>());
  const form = useForm<VaultEditDraft>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      title: entry?.title ?? "",
      category: entry?.category ?? "other",
      subcategory: entry?.subcategory ?? "",
      endpoints: currentEndpoints.length
        ? currentEndpoints.map(({ label, address, port }) => ({
            label: label ?? "",
            address: address ?? "",
            port: port?.toString() ?? "",
          }))
        : [emptyEndpoint],
      tags: entry?.tags.join(", ") ?? "",
      expiresAt: entry?.expires_at?.slice(0, 10) ?? "",
      login: "",
      secret: "",
      notes: "",
      removals: {},
      currentPassword: "",
    },
  });
  const {
    fields: endpoints,
    append: addEndpoint,
    remove: removeEndpoint,
  } = useFieldArray({
    control: form.control,
    name: "endpoints",
  });
  const [login, secret, notes, removals, category] = useWatch({
    control: form.control,
    name: ["login", "secret", "notes", "removals", "category"],
  });
  const requiresPassword =
    !entry ||
    Boolean(attachmentDraft.changes) ||
    prepareVaultTypeChange(typeDraft, entry).changedValues ||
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
    const typed = prepareVaultTypeChange(typeDraft, entry);
    if (attachments.some(({ description }) => !description.trim())) {
      setError("Informe a descrição de todos os anexos.");
      return;
    }
    if (typeDraft.credentialType === "custom" && !typeDraft.typeLabel.trim()) {
      setError("Informe um nome para o tipo personalizado.");
      return;
    }
    if (
      typed.customFields.some(
        ({ label, value }) => !label || (value && new TextEncoder().encode(value).length > 28000),
      )
    ) {
      setError(
        "Confira o rótulo e o tamanho de cada campo protegido. O limite por campo é de 28.000 bytes.",
      );
      return;
    }
    if (!valid && !typed.hasValue) {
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
    const equipmentIds = equipments.map(({ id }) => id);
    const equipmentId = equipmentIds[0] ?? null;
    const equipmentChanged =
      equipmentId !== entry?.equipment_id ||
      equipmentIds.length !== existingEquipments.length ||
      existingEquipments.some(({ id }) => !equipmentIds.includes(id));
    const data: Metadata = {
      title: draft.title,
      category: draft.category,
      subcategory: draft.subcategory || null,
      endpoints: draft.endpoints
        .filter(({ address, port }) => address || port)
        .map(({ label, address, port }) => ({
          label: label || null,
          address: address || null,
          port: port ? Number(port) : null,
        })),
      tags: tagsFrom(draft.tags),
      expiresAt: draft.expiresAt || null,
      equipmentId,
      equipmentIds: equipmentIds.length > 1 ? equipmentIds : undefined,
    };
    const changed = entry
      ? {
          title: data.title === entry.title ? undefined : data.title,
          category: data.category === entry.category ? undefined : data.category,
          subcategory:
            data.subcategory === (entry.subcategory ?? null) ? undefined : data.subcategory,
          endpoints: sameEndpoints(currentEndpoints, data.endpoints) ? undefined : data.endpoints,
          tags: JSON.stringify(data.tags) === JSON.stringify(entry.tags) ? undefined : data.tags,
          expiresAt:
            data.expiresAt === (entry.expires_at?.slice(0, 10) ?? null)
              ? undefined
              : data.expiresAt,
          equipmentId: equipmentChanged ? equipmentId : undefined,
          equipmentIds:
            equipmentChanged && (existingEquipments.length > 1 || equipmentIds.length > 1)
              ? equipmentIds
              : undefined,
        }
      : data;
    if (
      entry &&
      !Object.values(changed).some((value) => value !== undefined) &&
      !Object.values(typed.patch).some((value) => value !== undefined) &&
      !attachmentDraft.changes &&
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
        ...typed.patch,
        attachments: attachmentDraft.changes,
        ...patch,
        currentPassword: requiresPassword ? draft.currentPassword : undefined,
        ticketId: scope.ticketId,
      };
      if (new TextEncoder().encode(JSON.stringify(payload)).length > 127 * 1024) {
        setError(
          "A credencial excede o tamanho permitido. Reduza os campos ou divida os valores entre credenciais.",
        );
        return;
      }
      const body = entry
        ? { ...payload, version: entry.version }
        : { ...payload, companyId, requestId };
      let multipart: FormData | undefined;
      if (attachmentDraft.files.length) {
        multipart = new FormData();
        multipart.set("payload", JSON.stringify(body));
        attachmentDraft.files.forEach((file) => multipart?.append("files", file));
      }
      const request = multipart
        ? backendClient.sendFiles(
            entry
              ? `/vault/entries/${entry.id}/with-attachments`
              : "/vault/entries/with-attachments",
            entry ? "PATCH" : "POST",
            multipart,
          )
        : entry
          ? backendClient.patch(`/vault/entries/${entry.id}`, {
              ...payload,
              version: entry.version,
            })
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
        <form className="space-y-4" autoComplete="off" onSubmit={form.handleSubmit(save)}>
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
                  setEquipments([]);
                }}
                required
                disabled={action.busy}
              />
            )}
            {canUseEquipment && (
              <VaultEquipmentLinks
                key={companyId}
                queryScope={queryScope}
                companyId={companyId}
                ticketId={scope.ticketId}
                value={equipments}
                onChange={setEquipments}
                lockedId={scope.equipmentId}
                canClear={!entry?.equipment_id && !scope.equipmentId}
                disabled={action.busy}
              />
            )}
          </VaultFieldset>
          <VaultTypeFields
            draft={typeDraft}
            saved={savedFields}
            savedType={entry?.credential_type}
            disabled={action.busy}
            onChange={(next) => {
              if (
                !entry &&
                next.credentialType !== typeDraft.credentialType &&
                next.credentialType !== "generic" &&
                next.credentialType !== "custom" &&
                form.getValues("category") === "other"
              ) {
                form.setValue("category", "network", { shouldDirty: true });
              }
              setTypeDraft(next);
            }}
          />
          <VaultFieldset label="Identificação" className="sm:grid-cols-2 lg:grid-cols-6">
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
                  <Select
                    value={field.value}
                    disabled={action.busy}
                    onValueChange={(value) => {
                      if (value === field.value) return;
                      subcategoryDrafts.current.set(field.value, form.getValues("subcategory"));
                      field.onChange(value);
                      form.setValue("subcategory", subcategoryDrafts.current.get(value) ?? "", {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                    }}
                  >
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
            <div className="sm:col-span-2">
              <VaultEntryText
                label="Subcategoria"
                description="Escolha uma sugestão ou digite uma subcategoria."
                list={`${id}-subcategory-list`}
                autoComplete="off"
                maxLength={80}
                error={errors.subcategory?.message}
                disabled={action.busy}
                {...form.register("subcategory")}
              />
              <datalist id={`${id}-subcategory-list`}>
                {vaultSubcategorySuggestions[category].map((suggestion) => (
                  <option key={suggestion} value={suggestion} />
                ))}
              </datalist>
            </div>
            <VaultEntryText
              label="Tags (separadas por vírgula)"
              className="lg:col-span-4"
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
          <VaultFieldset label="Endereços e portas">
            {endpoints.map((endpoint, index) => {
              const rowErrors = errors.endpoints?.[index];
              return (
                <div
                  key={endpoint.id}
                  role="group"
                  aria-label={`Endereço ${index + 1}`}
                  className="grid grid-cols-[minmax(0,1fr)_5rem] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_minmax(0,0.75fr)_auto] sm:gap-3"
                >
                  <VaultEntryText
                    label="Endereço"
                    autoComplete="off"
                    maxLength={512}
                    disabled={action.busy}
                    error={rowErrors?.address?.message}
                    {...form.register(`endpoints.${index}.address`)}
                  />
                  <VaultEntryText
                    label="Porta"
                    inputMode="numeric"
                    maxLength={5}
                    disabled={action.busy}
                    error={rowErrors?.port?.message}
                    {...form.register(`endpoints.${index}.port`)}
                  />
                  <div className="col-span-2 flex items-start gap-2 sm:contents">
                    <VaultEntryText
                      label="Rótulo (opcional)"
                      className="min-w-0 flex-1"
                      autoComplete="off"
                      preventAutofill
                      maxLength={80}
                      disabled={action.busy}
                      error={rowErrors?.label?.message}
                      {...form.register(`endpoints.${index}.label`)}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="mt-5 size-11 text-destructive sm:size-9"
                      aria-label={`Remover endereço ${index + 1}`}
                      title={`Remover endereço ${index + 1}`}
                      disabled={action.busy}
                      onClick={() => {
                        if (endpoints.length === 1) addEndpointButton.current?.focus();
                        else {
                          const next = index === endpoints.length - 1 ? index - 1 : index + 1;
                          form.setFocus(`endpoints.${next}.address`);
                        }
                        removeEndpoint(index);
                      }}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              );
            })}
            <Button
              type="button"
              variant="outline"
              size="sm"
              ref={addEndpointButton}
              className={`justify-self-start ${vaultButtonClass}`}
              disabled={action.busy || endpoints.length >= vaultEndpointLimit}
              onClick={() =>
                addEndpoint(emptyEndpoint, { focusName: `endpoints.${endpoints.length}.address` })
              }
            >
              <Plus aria-hidden="true" />
              Adicionar endereço
            </Button>
          </VaultFieldset>
          <VaultTypedProtectedFields
            draft={typeDraft}
            onChange={setTypeDraft}
            saved={savedFields}
            disabled={action.busy}
            renderGenerator={(onGenerate) => (
              <PasswordGenerator disabled={action.busy} onGenerate={onGenerate} />
            )}
          />
          {(typeDraft.credentialType === "generic" ||
            vaultFields.some(
              (field) => entry?.[`has_${field}`] || { login, secret, notes }[field],
            )) && (
            <VaultFieldset label="Campos protegidos" className="sm:grid-cols-2">
              {vaultFields
                .filter(
                  (field) =>
                    typeDraft.credentialType === "generic" ||
                    entry?.[`has_${field}`] ||
                    { login, secret, notes }[field],
                )
                .map((field) => {
                  const label = vaultFieldLabels[field];
                  return (
                    <div
                      key={field}
                      className={cn(
                        "grid content-start gap-2",
                        field === "notes" && "sm:col-span-2",
                      )}
                    >
                      {field === "notes" ? (
                        <div className="grid gap-2">
                          <Label htmlFor={`${id}-notes`}>{label}</Label>
                          <Controller
                            control={form.control}
                            name="notes"
                            render={({ field: notesField }) => (
                              <VaultProtectedTextarea
                                {...notesField}
                                onBlur={() => notesField.onBlur()}
                                id={`${id}-notes`}
                                label={label}
                                autoComplete="off"
                                spellCheck={false}
                                maxLength={12000}
                                disabled={removals.notes}
                                aria-invalid={!!errors.notes}
                                aria-describedby={errors.notes ? `${id}-notes-error` : undefined}
                              />
                            )}
                          />
                          {errors.notes && (
                            <p id={`${id}-notes-error`} className="text-xs text-destructive">
                              {errors.notes.message}
                            </p>
                          )}
                        </div>
                      ) : (
                        <VaultEntryText
                          label={label}
                          protectedField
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
                          onGenerate={(value) =>
                            form.setValue("secret", value, { shouldDirty: true })
                          }
                        />
                      )}
                    </div>
                  );
                })}
            </VaultFieldset>
          )}
          <VaultAttachmentsEditor
            items={attachments}
            onChange={setAttachments}
            disabled={action.busy}
          />
          {requiresPassword && (
            <VaultEntryText
              label="Senha atual da sua conta"
              className="sm:max-w-sm"
              protectedField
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
