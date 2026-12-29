import { useState, type Key, type ReactNode } from "react";
import { ChevronsUpDown, Plus, Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type MultipleRecordsFieldProps = {
  id: string;
  label: string;
  pluralLabel: string;
  emptyLabel: string;
  rows: { key: Key; display: string; removable: boolean }[];
  renderField: (index: number, id: string, label: string) => ReactNode;
  renderIssue?: (index: number, id: string) => ReactNode;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onMakePrimary: (index: number) => void;
  disabled: boolean;
  addDisabled?: boolean;
  error?: string;
};

export function MultipleRecordsField({
  id,
  label,
  pluralLabel,
  emptyLabel,
  rows,
  renderField,
  renderIssue,
  onAdd,
  onRemove,
  onMakePrimary,
  disabled,
  addDisabled,
  error,
}: MultipleRecordsFieldProps) {
  const [open, setOpen] = useState(false);
  const count = rows.filter(({ display }) => display).length;
  const singular = label.toLocaleLowerCase("pt-BR");
  const helpId = `${id}-help`;

  return (
    <div className="min-w-0 space-y-2">
      <Popover open={open && !disabled} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            aria-invalid={!!error}
            aria-describedby={helpId}
            className="w-full justify-between font-normal"
          >
            <span className="truncate">
              {count === 0
                ? emptyLabel
                : count === 1
                  ? `1 ${singular} cadastrado`
                  : `${count} ${pluralLabel.toLocaleLowerCase("pt-BR")} cadastrados`}
            </span>
            <ChevronsUpDown aria-hidden="true" className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={pluralLabel}
          align="start"
          className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] p-0"
        >
          <div className="max-h-64 space-y-3 overflow-y-auto p-3">
            {rows.map(({ key, removable }, index) => {
              const fieldId = `${id}-value-${index}`;
              const rowLabel = `${label} ${index + 1}${index === 0 ? " · Principal" : ""}`;
              return (
                <div key={key} className="space-y-1.5">
                  <Label htmlFor={fieldId} className="text-xs">
                    {rowLabel}
                  </Label>
                  <div className="flex items-center gap-1.5">
                    <div className="min-w-0 flex-1">{renderField(index, fieldId, rowLabel)}</div>
                    {removable && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                        aria-label={`Remover ${singular} ${index + 1}`}
                        onClick={() => onRemove(index)}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  {renderIssue?.(index, fieldId)}
                </div>
              );
            })}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="px-0 text-primary"
              disabled={addDisabled}
              onClick={() => {
                onAdd();
                requestAnimationFrame(() =>
                  document.getElementById(`${id}-value-${rows.length}`)?.focus(),
                );
              }}
            >
              <Plus aria-hidden="true" />
              Adicionar {singular}
            </Button>
          </div>
          <div className="flex items-center justify-between border-t px-3 py-2 text-xs text-muted-foreground">
            {count} cadastrado(s)
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Concluir
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {count > 0 && (
        <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto rounded-md bg-muted/40 p-2">
          {rows.map(({ key, display, removable }, index) =>
            display ? (
              <div
                key={key}
                className="flex max-w-full items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs"
              >
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`Definir ${display} como ${singular} principal`}
                  aria-pressed={index === 0}
                  title={index === 0 ? `${label} principal` : "Definir como principal"}
                  className="shrink-0 rounded p-0.5 text-primary focus-visible:outline focus-visible:outline-2"
                  onClick={() => onMakePrimary(index)}
                >
                  <Star
                    aria-hidden="true"
                    className={`size-3.5 ${index === 0 ? "fill-primary" : ""}`}
                  />
                </button>
                <span className="truncate" title={display}>
                  {display}
                </span>
                {index === 0 && <span className="text-primary">· Principal</span>}
                {!disabled && removable && (
                  <button
                    type="button"
                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-destructive focus-visible:outline focus-visible:outline-2"
                    aria-label={`Remover ${singular} ${display}`}
                    onClick={() => onRemove(index)}
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                )}
              </div>
            ) : null,
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <p id={helpId} className="text-xs text-muted-foreground">
        Use a estrela para definir o principal.
      </p>
    </div>
  );
}
