import { useQuery } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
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
import { useVaultSearch } from "./use-vault-action";
import { buildVaultPath, type VaultOption, type VaultOptions } from "./vault-model";

const noOption = "none";

export function VaultOptionSelect({
  id: inputId,
  hideLabel = false,
  kind,
  label,
  value,
  onChange,
  companyId,
  ticketId,
  queryScope,
  disabled = false,
  required = false,
  emptyLabel,
  excludeId,
  excludeIds,
  allowEmpty = !required,
}: {
  id?: string;
  hideLabel?: boolean;
  kind: keyof VaultOptions;
  label: string;
  value: VaultOption | null;
  onChange: (value: VaultOption | null) => void;
  companyId?: string;
  ticketId?: string;
  queryScope: readonly string[];
  disabled?: boolean;
  required?: boolean;
  emptyLabel: string;
  excludeId?: string;
  excludeIds?: readonly string[];
  allowEmpty?: boolean;
}) {
  const fallbackId = useId();
  const id = inputId ?? fallbackId;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const search = useVaultSearch(text);
  const canQuery = !disabled && (kind === "companies" || !!companyId);
  const searchText = text.trim();
  const waitingForSearch = searchText !== search;
  const result = useQuery({
    queryKey: [...queryScope, "options", { companyId, ticketId, search }],
    queryFn: () =>
      backendClient.get<VaultOptions>(
        buildVaultPath("/vault/options", { companyId, ticketId, search }),
      ),
    enabled: canQuery && open && !waitingForSearch,
    staleTime: 30_000,
    retry: false,
  });
  const loading = waitingForSearch || result.isFetching || result.isPending;
  const loaded = !loading && result.isSuccess;
  const found = loaded
    ? result.data[kind].filter(
        (option) => option.id !== excludeId && !excludeIds?.includes(option.id),
      )
    : [];
  const options =
    value && !searchText && (!open || loaded) && !found.some((option) => option.id === value.id)
      ? [value, ...found]
      : found;
  const emptyMessage = loading ? (
    <span role="status">Buscando opções…</span>
  ) : result.isError ? (
    <div className="grid justify-items-center gap-2 text-destructive" role="alert">
      <span>Não foi possível buscar opções.</span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onKeyDown={(event) => {
          // Keep Enter on this button from being handled as option selection.
          if (event.key === "Enter") event.stopPropagation();
        }}
        onClick={() => void result.refetch()}
      >
        Tentar novamente
      </Button>
    </div>
  ) : undefined;

  return (
    <div className="grid content-start gap-2">
      {!hideLabel && (
        <Label htmlFor={id}>
          {label}
          {required && <span aria-hidden="true"> *</span>}
        </Label>
      )}
      <Select
        value={value?.id ?? ""}
        required={required}
        disabled={!canQuery}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setText("");
        }}
        onValueChange={(next) => onChange(options.find((option) => option.id === next) ?? null)}
      >
        <SelectTrigger id={id} className={vaultInputClass} aria-required={required || undefined}>
          <SelectValue placeholder={emptyLabel}>{value?.name}</SelectValue>
        </SelectTrigger>
        <SelectContent
          aria-label={`Selecionar ${label.toLocaleLowerCase("pt-BR")}`}
          search={{ value: text, onValueChange: setText, maxLength: 100 }}
          emptyMessage={emptyMessage}
        >
          {allowEmpty && !searchText && loaded && (
            <SelectItem value={noOption}>{emptyLabel}</SelectItem>
          )}
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export const vaultButtonClass = "min-h-11 sm:min-h-8";
export const vaultInputClass = "h-11 text-sm sm:h-9";

export function VaultFieldset({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <fieldset className={cn("grid min-w-0 gap-3 rounded-lg border p-3", className)}>
      <legend className="px-1 text-sm font-semibold">{label}</legend>
      {children}
    </fieldset>
  );
}

export function VaultActionError({ children }: { children: string | null }) {
  return (
    children && (
      <p
        role="alert"
        className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
      >
        {children}
      </p>
    )
  );
}
