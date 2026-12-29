import { format, parseISO } from "date-fns";
import { Plus, Trash2 } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { VaultFieldset, vaultButtonClass, vaultInputClass } from "./vault-controls";
import {
  vaultAttributeKeys,
  vaultAttributeLabels,
  vaultTypeOptions,
  vaultPresets,
  vaultProtectedFieldLimit,
  type VaultCredentialType,
  type VaultCustomField,
  type VaultFieldDraft,
  type VaultTypeDraft,
} from "./vault-credential-types";
import { VaultProtectedInput, VaultProtectedTextarea } from "./vault-protected-input";

function newField(label = "", kind: VaultFieldDraft["kind"] = "password"): VaultFieldDraft {
  return { id: crypto.randomUUID(), label, kind, expiresAt: "", value: "" };
}

function unusedSuggestions(type: VaultCredentialType, fields: VaultFieldDraft[]) {
  return (vaultPresets[type]?.fields ?? []).filter(
    ({ label }) =>
      !fields.some(
        (field) =>
          field.label.trim().toLocaleLowerCase("pt-BR") === label.toLocaleLowerCase("pt-BR"),
      ),
  );
}

type TypedProps = {
  draft: VaultTypeDraft;
  onChange: (draft: VaultTypeDraft) => void;
  disabled: boolean;
};

export function VaultTypeFields({
  draft,
  onChange,
  disabled,
  saved,
  savedType,
}: TypedProps & {
  saved: VaultCustomField[];
  savedType?: VaultCredentialType;
}) {
  const id = useId();
  const preset = vaultPresets[draft.credentialType];
  const attributes = vaultAttributeKeys.filter(
    (key) =>
      preset?.attributes.includes(key) ||
      draft.credentialType === "custom" ||
      draft.attributes[key],
  );

  function selectType(credentialType: VaultCredentialType) {
    const fields = draft.fields.filter(({ id, label, value, expiresAt }) => {
      const wasSuggestion = preset?.fields.some((item) => item.label === label);
      return !wasSuggestion || value || expiresAt || saved.some((field) => field.id === id);
    });
    const suggestions = unusedSuggestions(credentialType, fields).slice(
      0,
      vaultProtectedFieldLimit - fields.length,
    );
    onChange({
      ...draft,
      credentialType,
      fields: [...fields, ...suggestions.map(({ label, kind }) => newField(label, kind))],
    });
  }

  return (
    <VaultFieldset label="Tipo e finalidade" className="sm:grid-cols-2">
      <div className="grid gap-2">
        <Label htmlFor={`${id}-type`}>Tipo de credencial</Label>
        <Select value={draft.credentialType} onValueChange={selectType} disabled={disabled}>
          <SelectTrigger id={`${id}-type`} className={vaultInputClass}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent aria-label="Selecionar tipo de credencial">
            {vaultTypeOptions(savedType).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {draft.credentialType === "custom" && (
        <div className="grid gap-2">
          <Label htmlFor={`${id}-label`}>Nome do tipo personalizado</Label>
          <Input
            id={`${id}-label`}
            className={vaultInputClass}
            required
            maxLength={80}
            disabled={disabled}
            value={draft.typeLabel}
            onChange={(event) => onChange({ ...draft, typeLabel: event.target.value })}
          />
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-purpose`}>Finalidade</Label>
        <Input
          id={`${id}-purpose`}
          className={vaultInputClass}
          maxLength={160}
          autoComplete="off"
          disabled={disabled}
          value={draft.purpose}
          list={preset?.purposes?.length ? `${id}-purposes` : undefined}
          onChange={(event) => onChange({ ...draft, purpose: event.target.value })}
        />
        {preset?.purposes?.length && (
          <datalist id={`${id}-purposes`}>
            {preset.purposes.map((purpose) => (
              <option key={purpose} value={purpose} />
            ))}
          </datalist>
        )}
      </div>
      {attributes.map((key) => (
        <div key={key} className="grid gap-2">
          <Label htmlFor={`${id}-${key}`}>{vaultAttributeLabels[key]}</Label>
          <Input
            id={`${id}-${key}`}
            className={vaultInputClass}
            maxLength={160}
            autoComplete="off"
            disabled={disabled}
            value={draft.attributes[key] ?? ""}
            onChange={(event) =>
              onChange({ ...draft, attributes: { ...draft.attributes, [key]: event.target.value } })
            }
          />
        </div>
      ))}
    </VaultFieldset>
  );
}

export function VaultTypedProtectedFields({
  draft,
  onChange,
  disabled,
  saved,
  renderGenerator,
}: TypedProps & {
  saved: VaultCustomField[];
  renderGenerator: (onGenerate: (value: string) => void) => ReactNode;
}) {
  const id = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const labelInputs = useRef(new Map<string, HTMLInputElement>());
  const suggestions = unusedSuggestions(draft.credentialType, draft.fields);
  const available = vaultProtectedFieldLimit - draft.fields.length;

  function updateField(index: number, patch: Partial<VaultFieldDraft>) {
    onChange({
      ...draft,
      fields: draft.fields.map((field, position) =>
        index === position ? { ...field, ...patch } : field,
      ),
    });
  }

  function addFields(fields: VaultFieldDraft[]) {
    onChange({ ...draft, fields: [...draft.fields, ...fields] });
    const first = fields[0];
    if (first) requestAnimationFrame(() => labelInputs.current.get(first.id)?.focus());
  }

  function removeField(index: number) {
    const fields = draft.fields.filter((_, position) => index !== position);
    onChange({ ...draft, fields });
    const next = fields[Math.min(index, fields.length - 1)];
    if (next) labelInputs.current.get(next.id)?.focus();
    else addButton.current?.focus();
  }

  return (
    <VaultFieldset
      label={
        draft.credentialType === "generic"
          ? "Campos protegidos adicionais"
          : "Campos protegidos do tipo"
      }
    >
      {draft.fields.map((field, index) => {
        const key = `${id}-${field.id}`;
        const stored = saved.find(({ id }) => id === field.id);
        const label = field.label.trim() || `campo ${index + 1}`;
        const inputProps = {
          id: `${key}-value`,
          label,
          value: field.value,
          disabled,
          maxLength: 12000,
          spellCheck: false,
          placeholder: stored?.has_value ? "Preencha para substituir" : undefined,
          onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            updateField(index, { value: event.target.value }),
        };
        return (
          <div
            key={field.id}
            role="group"
            aria-label={label}
            className="grid gap-3 rounded-md border p-3"
          >
            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
              <div className="grid gap-2">
                <Label htmlFor={`${key}-label`}>Rótulo do campo {index + 1}</Label>
                <Input
                  id={`${key}-label`}
                  className={vaultInputClass}
                  maxLength={80}
                  autoComplete="off"
                  ref={(element) => {
                    if (element) labelInputs.current.set(field.id, element);
                    else labelInputs.current.delete(field.id);
                  }}
                  disabled={disabled}
                  value={field.label}
                  required={Boolean(field.value || field.expiresAt)}
                  onChange={(event) => updateField(index, { label: event.target.value })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor={`${key}-kind`}>Formato</Label>
                <Select
                  value={field.kind}
                  disabled={disabled}
                  onValueChange={(kind: VaultFieldDraft["kind"]) => updateField(index, { kind })}
                >
                  <SelectTrigger id={`${key}-kind`} className={vaultInputClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent aria-label="Selecionar formato">
                    <SelectItem value="password">Linha única</SelectItem>
                    <SelectItem value="multiline">Várias linhas</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor={`${key}-expiry`}>Expiração do campo</Label>
                <Input
                  id={`${key}-expiry`}
                  type="date"
                  min="0001-01-01"
                  max="9999-12-31"
                  className={vaultInputClass}
                  disabled={disabled}
                  value={field.expiresAt}
                  onChange={(event) => updateField(index, { expiresAt: event.target.value })}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-11 justify-self-start text-destructive sm:size-9"
                title={`Remover ${label}`}
                aria-label={`Remover ${label}`}
                disabled={disabled}
                onClick={() => removeField(index)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
            <div className="grid gap-2">
              <Label htmlFor={inputProps.id}>{field.label.trim() || "Valor protegido"}</Label>
              {field.kind === "multiline" ? (
                <VaultProtectedTextarea {...inputProps} autoComplete="off" />
              ) : (
                <VaultProtectedInput
                  {...inputProps}
                  className={vaultInputClass}
                  autoComplete="new-password"
                />
              )}
              {stored?.rotated_at && (
                <p className="text-xs text-muted-foreground">
                  Última atualização do valor em {format(parseISO(stored.rotated_at), "dd/MM/yyyy")}
                </p>
              )}
              {field.kind === "password" &&
                /senha|segredo/i.test(field.label) &&
                renderGenerator((value) => updateField(index, { value }))}
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          ref={addButton}
          type="button"
          size="sm"
          variant="outline"
          className={vaultButtonClass}
          disabled={disabled || !available}
          onClick={() => addFields([newField()])}
        >
          <Plus aria-hidden="true" /> Adicionar campo protegido
        </Button>
        {suggestions.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={vaultButtonClass}
            disabled={disabled || !available}
            onClick={() =>
              addFields(
                suggestions.slice(0, available).map(({ label, kind }) => newField(label, kind)),
              )
            }
          >
            <Plus aria-hidden="true" /> Adicionar campos do modelo
          </Button>
        )}
      </div>
    </VaultFieldset>
  );
}
