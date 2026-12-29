import { Paperclip, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { VaultFieldset, vaultButtonClass } from "./vault-controls";
import type { VaultAttachmentDraft } from "./vault-model";

const maxFiles = 5;
const maxFileBytes = 2 * 1024 * 1024;
const maxTotalBytes = 5 * 1024 * 1024;

export function VaultAttachmentsEditor({
  items,
  onChange,
  disabled,
}: {
  items: VaultAttachmentDraft[];
  onChange: (values: VaultAttachmentDraft[]) => void;
  disabled: boolean;
}) {
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  return (
    <VaultFieldset label="Anexos">
      <p className="text-xs text-muted-foreground">
        Até 5 arquivos de 2 MB cada, somando até 5 MB. Informe uma descrição para cada arquivo.
      </p>
      <input
        type="file"
        aria-label="Selecionar arquivos para anexar"
        multiple
        className="sr-only"
        tabIndex={-1}
        ref={picker}
        disabled={disabled || items.length >= maxFiles}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (!files.length) return;
          if (
            files.length + items.length > maxFiles ||
            files.some(
              ({ size, name }) => !size || size > maxFileBytes || name.trim().length > 200,
            ) ||
            files.reduce((sum, { size }) => sum + size, 0) +
              items.reduce((sum, { size_bytes }) => sum + size_bytes, 0) >
              maxTotalBytes
          ) {
            setError("Confira a quantidade, o tamanho e os nomes dos arquivos.");
            return;
          }
          setError("");
          onChange([
            ...items,
            ...files.map((file) => ({
              file,
              id: crypto.randomUUID(),
              filename: file.name.trim(),
              size_bytes: file.size,
              description: "",
            })),
          ]);
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={`justify-self-start ${vaultButtonClass}`}
        disabled={disabled || items.length >= maxFiles}
        onClick={() => picker.current?.click()}
      >
        <Paperclip aria-hidden="true" /> Adicionar anexos
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {items.map((item, index) => (
        <div key={item.id} className="grid min-w-0 gap-2 rounded-md border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 break-all text-sm font-medium">{item.filename}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0 text-destructive"
              aria-label={`Remover anexo ${item.filename}`}
              disabled={disabled}
              onClick={() => {
                setError("");
                onChange(items.filter(({ id }) => id !== item.id));
              }}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
          <Label htmlFor={`${id}-${item.id}`}>Descrição do anexo {index + 1}</Label>
          <Input
            id={`${id}-${item.id}`}
            required
            maxLength={200}
            autoComplete="off"
            disabled={disabled}
            value={item.description}
            onChange={(event) =>
              onChange(
                items.map((old) =>
                  old.id === item.id ? { ...old, description: event.target.value } : old,
                ),
              )
            }
          />
        </div>
      ))}
    </VaultFieldset>
  );
}
