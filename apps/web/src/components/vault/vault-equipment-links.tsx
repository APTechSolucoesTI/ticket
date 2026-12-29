import { useId, useState } from "react";
import { MultipleRecordsField } from "@/components/multiple-records-field";
import { Label } from "@/components/ui/label";
import { VaultOptionSelect } from "./vault-controls";
import { vaultEquipmentLimit, type VaultOption } from "./vault-model";

export function VaultEquipmentLinks({
  value,
  onChange,
  companyId,
  ticketId,
  queryScope,
  lockedId,
  canClear = false,
  disabled,
}: {
  value: VaultOption[];
  onChange: (value: VaultOption[]) => void;
  companyId?: string;
  ticketId?: string;
  queryScope: readonly string[];
  lockedId?: string;
  canClear?: boolean;
  disabled: boolean;
}) {
  const id = useId();
  const [adding, setAdding] = useState(false);
  const items = value.length === 0 || adding ? [...value, null] : value;
  const disabledField = disabled || !companyId;
  const limitReached = value.length >= vaultEquipmentLimit;

  function setEquipment(index: number, option: VaultOption | null) {
    if (
      !option ||
      value.some((current, position) => position !== index && current.id === option.id)
    )
      return;
    if (index === value.length) {
      if (limitReached) return;
      setAdding(false);
      onChange([...value, option]);
    } else {
      onChange(value.map((current, position) => (position === index ? option : current)));
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>Equipamentos</Label>
      <MultipleRecordsField
        id={id}
        label="Equipamento"
        pluralLabel="Equipamentos"
        emptyLabel={companyId ? "Adicionar equipamentos" : "Selecione o cliente primeiro"}
        rows={items.map((option) => ({
          key: option?.id ?? "new",
          display: option?.name ?? "",
          removable: option ? option.id !== lockedId && (canClear || value.length > 1) : adding,
        }))}
        disabled={disabledField}
        addDisabled={limitReached || adding || value.length === 0}
        onAdd={() => setAdding(true)}
        onRemove={(index) => {
          if (index === value.length) setAdding(false);
          else onChange(value.filter((_, position) => position !== index));
        }}
        onMakePrimary={(index) => {
          if (index > 0) {
            onChange([value[index], ...value.filter((_, position) => position !== index)]);
          }
        }}
        renderField={(index, fieldId, label) => (
          <VaultOptionSelect
            id={fieldId}
            hideLabel
            kind="equipments"
            label={label}
            value={items[index]}
            onChange={(option) => setEquipment(index, option)}
            companyId={companyId}
            ticketId={ticketId}
            queryScope={queryScope}
            emptyLabel="Selecione o equipamento"
            excludeIds={value.filter((_, position) => position !== index).map(({ id }) => id)}
            disabled={disabledField || Boolean(lockedId && items[index]?.id === lockedId)}
            allowEmpty={false}
          />
        )}
      />
    </div>
  );
}
