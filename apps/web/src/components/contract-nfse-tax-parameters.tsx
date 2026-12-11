import { useId, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fiscalParametersSchema, type FiscalParameters } from "@/lib/contract-nfse-details";

const retentionOptions = [
  ["0", "PIS, Cofins e CSLL não retidos"],
  ["1", "PIS e Cofins retidos"],
  ["2", "PIS e Cofins não retidos"],
  ["3", "PIS, Cofins e CSLL retidos"],
  ["4", "PIS e Cofins retidos, CSLL não retida"],
  ["5", "Somente PIS retido"],
  ["6", "Somente Cofins retida"],
  ["7", "Cofins e CSLL retidas"],
  ["8", "Somente CSLL retida"],
  ["9", "PIS e CSLL retidos"],
] as const;

const immunityOptions = [
  ["0", "Tipo não informado na nota de origem"],
  ["1", "Patrimônio, renda ou serviços entre entes públicos"],
  ["2", "Templos de qualquer culto"],
  ["3", "Partidos, sindicatos e instituições sem fins lucrativos"],
  ["4", "Livros, jornais, periódicos e papel de impressão"],
  ["5", "Fonogramas e videofonogramas musicais brasileiros"],
] as const;

type Entry = keyof FiscalParameters;

type Props = {
  value: FiscalParameters;
  onChange: (field: Entry, value: string) => void;
  issTaxation: string;
  operatorPercentage: number | null;
  municipalFields: ReactNode;
  disabled: boolean;
  showErrors: boolean;
};

export function ContractNfseTaxParameters({
  value,
  onChange,
  issTaxation,
  operatorPercentage,
  municipalFields,
  disabled,
  showErrors,
}: Props) {
  const id = useId();
  const parsed = fiscalParametersSchema.safeParse(value);
  const issues = parsed.success ? [] : parsed.error.issues;
  const [overridePercentage, setOverridePercentage] = useState(
    Boolean(value.approximateTaxPercentage),
  );
  const operatorRate =
    operatorPercentage === null
      ? "Percentual a definir na empresa operadora"
      : new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 2 }).format(
          operatorPercentage / 100,
        );

  function field(key: Entry, label: string, options?: readonly (readonly [string, string])[]) {
    const fieldId = id + "-" + key;
    const error = showErrors ? issues.find((issue) => issue.path[0] === key)?.message : undefined;
    return (
      <div className="min-w-0 space-y-1">
        <Label htmlFor={fieldId}>{label}</Label>
        {options ? (
          <Select
            value={value[key] || "unset"}
            disabled={disabled}
            onValueChange={(next) => onChange(key, next === "unset" ? "" : next)}
          >
            <SelectTrigger id={fieldId} className="min-h-11 sm:min-h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unset">A definir</SelectItem>
              {options.map(([option, name]) => (
                <SelectItem key={option} value={option}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            id={fieldId}
            inputMode={key === "issRate" || key === "approximateTaxPercentage" ? "decimal" : "text"}
            className="min-h-11 font-mono sm:min-h-8"
            value={value[key]}
            onChange={(event) => onChange(key, event.target.value)}
            disabled={disabled}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? fieldId + "-error" : undefined}
          />
        )}
        {error && (
          <p id={fieldId + "-error"} className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    );
  }

  function section(title: string, children: ReactNode) {
    return (
      <fieldset className="min-w-0 rounded-lg border border-border p-3">
        <legend className="px-1 text-sm font-semibold">{title}</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
      </fieldset>
    );
  }

  return (
    <>
      {section(
        "Tributação municipal (ISSQN)",
        <>
          {municipalFields}
          {issTaxation === "1" && field("issRate", "Alíquota de ISS (%)")}
          {issTaxation === "2" && field("issImmunity", "Tipo de imunidade", immunityOptions)}
          {field("issSuspension", "Suspensão da exigibilidade", [
            ["1", "Decisão judicial"],
            ["2", "Processo administrativo"],
          ])}
          {value.issSuspension && field("issSuspensionProcess", "Número do processo")}
          {field("municipalBenefit", "Identificador do benefício municipal")}
        </>,
      )}
      {section(
        "Tributação federal",
        <>
          {field("pisCofinsCst", "CST de PIS/Cofins")}
          {field("pisCofinsWithholding", "Retenção de PIS, Cofins e CSLL", retentionOptions)}
        </>,
      )}
      {section(
        "Percentual aproximado dos tributos",
        <>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + "-origin"}>Origem do percentual</Label>
            <Select
              value={overridePercentage ? "contract" : "operator"}
              onValueChange={(next) => {
                setOverridePercentage(next === "contract");
                if (next === "operator") onChange("approximateTaxPercentage", "");
              }}
              disabled={disabled}
            >
              <SelectTrigger id={id + "-origin"} className="min-h-11 sm:min-h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="operator">Empresa operadora</SelectItem>
                <SelectItem value="contract">Personalizar no contrato</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {!overridePercentage ? (
            <div className="space-y-1">
              <span className="text-sm font-medium">Simples Nacional (%)</span>
              <p className="text-sm text-muted-foreground">{operatorRate}</p>
            </div>
          ) : (
            field("approximateTaxPercentage", "Simples Nacional (%)")
          )}
        </>,
      )}
      {section(
        "Reforma Tributária — IBS/CBS",
        <>
          {field("ibsCbsCst", "CST de IBS/CBS")}
          {field("ibsCbsClassification", "Classificação tributária de IBS/CBS")}
          {field("ibsCbsOperation", "Indicador da operação")}
          {field("purpose", "Finalidade da NFS-e", [["0", "Regular"]])}
          {field("finalConsumer", "Operação de consumo pessoal", [
            ["0", "Não"],
            ["1", "Sim"],
          ])}
          {field("recipient", "Destinatário do serviço", [
            ["0", "O próprio tomador"],
            ["1", "Diferente do tomador"],
          ])}
          {field("presumedCredit", "Classificação de crédito presumido")}
          {field("regularCst", "CST da tributação regular")}
          {field("regularClassification", "Classificação da tributação regular")}
        </>,
      )}
    </>
  );
}
