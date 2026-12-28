import { Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VaultOptionSelect, vaultButtonClass } from "./vault-controls";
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
  const [primary, ...additional] = value;
  const limitReached = value.length >= vaultEquipmentLimit;
  const selectScope = { companyId, ticketId, queryScope };

  function makePrimary(option: VaultOption | null) {
    if (!option) {
      if (canClear) onChange([]);
      return;
    }
    if (limitReached && !value.some(({ id }) => id === option.id)) return;
    onChange([option, ...value.filter(({ id }) => id !== option.id)]);
  }

  return (
    <div className="grid min-w-0 content-start gap-3">
      <VaultOptionSelect
        {...selectScope}
        kind="equipments"
        label="Equipamento principal"
        value={primary ?? null}
        onChange={makePrimary}
        emptyLabel={companyId ? "Sem equipamento" : "Selecione o cliente primeiro"}
        disabled={disabled || limitReached}
        allowEmpty={canClear}
      />
      {primary && (
        <>
          <VaultOptionSelect
            {...selectScope}
            kind="equipments"
            label="Adicionar equipamento"
            value={null}
            onChange={(option) => {
              if (option && !limitReached) onChange([...value, option]);
            }}
            emptyLabel={limitReached ? "Limite de equipamentos atingido" : "Buscar equipamento"}
            excludeIds={value.map(({ id }) => id)}
            disabled={disabled || limitReached}
            allowEmpty={false}
          />
          {additional.length > 0 && (
            <ul aria-label="Equipamentos adicionais" className="divide-y rounded-md border">
              {additional.map((option) => (
                <li
                  key={option.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-2"
                >
                  <span className="min-w-0 break-words text-sm">{option.name}</span>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className={vaultButtonClass}
                      aria-label={`Tornar principal ${option.name}`}
                      disabled={disabled}
                      onClick={() => makePrimary(option)}
                    >
                      <Star aria-hidden="true" />
                      Tornar principal
                    </Button>
                    {option.id !== lockedId && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-11 sm:size-8"
                        aria-label={`Remover ${option.name}`}
                        disabled={disabled}
                        onClick={() => onChange(value.filter(({ id }) => id !== option.id))}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
