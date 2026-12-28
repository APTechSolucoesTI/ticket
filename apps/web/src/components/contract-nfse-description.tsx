import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { descriptionVariables, renderNfseDescription } from "@/lib/contract-nfse-details";

export function ContractNfseDescription({
  value,
  onChange,
  disabled,
  error,
  linkedEquipmentCount,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  error?: string;
  linkedEquipmentCount?: number | null;
}) {
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [competence, setCompetence] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [amount, setAmount] = useState("");
  const [year, month] = competence.split("-");
  const [dueYear, dueMonth, day] = dueDate.split("-");
  const valueNumber = Number(amount.replace(",", "."));
  const preview = renderNfseDescription(value, {
    COMPETENCIA: year && month ? month + "/" + year : undefined,
    VENCIMENTO: day && dueMonth && dueYear ? [day, dueMonth, dueYear].join("/") : undefined,
    VALOR_MEDICAO:
      amount.trim() && Number.isFinite(valueNumber)
        ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(valueNumber)
        : undefined,
    QTDE_VINCULADA: linkedEquipmentCount === undefined ? "" : linkedEquipmentCount?.toString(),
  });

  function insert(name: string) {
    const token = "{" + name + "}";
    const start = input.current?.selectionStart ?? value.length;
    const end = input.current?.selectionEnd ?? start;
    const next = value.slice(0, start) + token + value.slice(end);
    if (next.length > 2000) {
      toast.error("O modelo pode ter até 2.000 caracteres.");
      return;
    }
    onChange(next);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-border p-3">
      <div className="space-y-1">
        <Label htmlFor={id}>Descrição do serviço/fornecimento</Label>
        <Textarea
          ref={input}
          id={id}
          rows={3}
          maxLength={2000}
          value={value}
          readOnly={disabled}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={Boolean(error)}
          aria-errormessage={error ? id + "-error" : undefined}
          aria-describedby={error ? id + "-error" : undefined}
        />
        {error && (
          <p id={id + "-error"} className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      {!disabled && (
        <div className="flex flex-wrap gap-2" aria-label="Inserir variável">
          {Object.entries(descriptionVariables)
            .filter(([name]) => name !== "QTDE_VINCULADA" || linkedEquipmentCount !== undefined)
            .map(([name, label]) => (
              <Button
                key={name}
                variant="outline"
                size="sm"
                type="button"
                className="min-h-11 sm:min-h-8"
                onClick={() => insert(name)}
              >
                Inserir {label}
              </Button>
            ))}
        </div>
      )}
      <details className="space-y-3">
        <summary className="cursor-pointer py-2 text-sm font-medium focus-visible:outline-ring">
          Simular descrição da medição
        </summary>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + "-competence"}>Competência</Label>
            <Input
              id={id + "-competence"}
              type="month"
              value={competence}
              onChange={(e) => setCompetence(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + "-date"}>Vencimento</Label>
            <Input
              id={id + "-date"}
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + "-amount"}>Valor da medição (R$)</Label>
            <Input
              id={id + "-amount"}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
        </div>
        <output className="block whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">
          {preview || "Preencha o modelo de descrição para visualizar o resultado."}
        </output>
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={!preview}
          className="min-h-11 sm:min-h-8"
          onClick={() => {
            void navigator.clipboard.writeText(preview).then(
              () => toast.success("Descrição copiada."),
              () => toast.error("Não foi possível copiar a descrição."),
            );
          }}
        >
          Copiar descrição
        </Button>
      </details>
    </div>
  );
}
