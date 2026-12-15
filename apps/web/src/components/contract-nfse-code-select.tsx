import { useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { filterOption } from "@/lib/select-options";

const visibleOptionLimit = 50;

type Props = {
  id: string;
  label: string;
  catalog: Readonly<Record<string, string>>;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  requiredMark?: boolean;
  formatLabel?: (code: string, description: string) => string;
  emptyLabel?: string;
  searchPlaceholder?: string;
  help?: string;
  error?: string;
};

export function ContractNfseCodeSelect({
  id,
  label,
  catalog,
  value,
  onChange,
  disabled,
  requiredMark,
  formatLabel,
  emptyLabel = "A definir",
  searchPlaceholder = "Buscar por código ou descrição…",
  help,
  error,
}: Props) {
  const [search, setSearch] = useState("");
  const code = value.trim();
  const description = catalog[code] ?? (code ? "Código gravado fora do catálogo." : undefined);
  const query = search.trim();
  const term = /^\d+(?:[.\s]+\d+)+$/.test(query) ? query.replace(/[.\s]/g, "") : query;
  const catalogOptions = useMemo(
    () => Object.entries(catalog).sort(([first], [second]) => first.localeCompare(second)),
    [catalog],
  );
  const options =
    code && description && !catalog[code]
      ? [[code, description], ...catalogOptions]
      : catalogOptions;
  const matches = query
    ? options.filter(([option, text]) => filterOption(option, term, [text]))
    : options;
  const visibleOptions = matches.slice(0, visibleOptionLimit);
  if (!query && code && description && !visibleOptions.some(([option]) => option === code)) {
    visibleOptions.unshift([code, description]);
  }
  const selectedLabel = formatLabel && code && description ? formatLabel(code, description) : "";
  const hint = error ?? help ?? (formatLabel ? undefined : description);
  const describedBy = [selectedLabel && id + "-selection", hint && id + "-hint"]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>
        {label}
        {requiredMark ? " *" : ""}
      </Label>
      <Select
        value={code || "unset"}
        disabled={disabled}
        onOpenChange={() => setSearch("")}
        onValueChange={(next) => onChange(next === "unset" ? "" : next)}
      >
        <SelectTrigger
          id={id}
          className="min-h-11 sm:min-h-8"
          aria-invalid={Boolean(error)}
          aria-errormessage={error ? id + "-hint" : undefined}
          aria-describedby={describedBy || undefined}
        >
          <SelectValue
            id={selectedLabel ? id + "-selection" : undefined}
            title={selectedLabel || undefined}
          >
            {selectedLabel || code || emptyLabel}
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          aria-label={"Selecionar " + label.toLocaleLowerCase("pt-BR")}
          searchPlaceholder={searchPlaceholder}
          search={{ value: search, onValueChange: setSearch, maxLength: 100 }}
        >
          {filterOption(emptyLabel, term) > 0 && (
            <>
              <SelectItem value="unset">{emptyLabel}</SelectItem>
            </>
          )}
          {visibleOptions.map(([option, text]) => (
            <SelectItem key={option} value={option}>
              {formatLabel ? formatLabel(option, text) : option + " · " + text}
            </SelectItem>
          ))}
          {matches.length > visibleOptionLimit && (
            <SelectLabel>Refine a busca para ver outras opções.</SelectLabel>
          )}
        </SelectContent>
      </Select>
      {hint && (
        <p
          id={id + "-hint"}
          className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
        >
          {hint}
        </p>
      )}
    </div>
  );
}
