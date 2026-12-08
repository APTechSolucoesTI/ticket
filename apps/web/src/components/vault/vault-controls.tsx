import { useQuery } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { backendClient } from "@/lib/backend-client";
import { cn } from "@/lib/utils";
import { useVaultSearch } from "./use-vault-action";
import { buildVaultPath, type VaultOption, type VaultOptions } from "./vault-model";

export function VaultOptionSelect({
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
}: {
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
}) {
  const id = useId();
  const [text, setText] = useState("");
  const search = useVaultSearch(text);
  const canQuery = !disabled && (kind === "companies" || !!companyId);
  const result = useQuery({
    queryKey: [...queryScope, "options", { companyId, ticketId, search }],
    queryFn: () =>
      backendClient.get<VaultOptions>(
        buildVaultPath("/vault/options", { companyId, ticketId, search }),
      ),
    enabled: canQuery,
    staleTime: 30_000,
    retry: false,
  });
  const found = (result.data?.[kind] ?? []).filter((option) => option.id !== excludeId);
  const options =
    value && !found.some((option) => option.id === value.id) ? [value, ...found] : found;
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className={vaultSelectClass}
        value={value?.id ?? ""}
        required={required}
        disabled={!canQuery}
        onChange={(event) =>
          onChange(options.find((option) => option.id === event.target.value) ?? null)
        }
      >
        <option value="">{emptyLabel}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
      {canQuery && (
        <>
          <Label className="sr-only" htmlFor={`${id}-search`}>
            Buscar {label.toLocaleLowerCase("pt-BR")}
          </Label>
          <Input
            id={`${id}-search`}
            className="h-11 text-sm sm:h-8"
            type="search"
            maxLength={100}
            placeholder={`Buscar ${label.toLocaleLowerCase("pt-BR")}…`}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {result.isFetching && (
            <p role="status" className="text-xs text-muted-foreground">
              Buscando opções…
            </p>
          )}
          {result.isSuccess && !result.isFetching && found.length === 0 && (
            <p role="status" className="text-xs text-muted-foreground">
              Nenhuma opção encontrada.
            </p>
          )}
          {result.isError && (
            <div
              className="flex flex-wrap items-center gap-2 text-xs text-destructive"
              role="alert"
            >
              <span>Não foi possível buscar opções.</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void result.refetch()}
              >
                Tentar novamente
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export const vaultSelectClass =
  "h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:h-9";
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
