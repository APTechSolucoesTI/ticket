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
import type { FiscalParameters } from "@/lib/contract-nfse-details";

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
type Options = readonly (readonly [string, string])[];

export function ContractNfseParameterField({
  label,
  value,
  onChange,
  disabled,
  error,
  options,
  inputMode = "numeric",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  error?: string;
  options?: Options;
  inputMode?: "numeric" | "decimal";
}) {
  const id = useId();
  const errorId = error ? id + "-error" : undefined;

  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {options ? (
        <Select
          value={value || "unset"}
          disabled={disabled}
          onValueChange={(next) => onChange(next === "unset" ? "" : next)}
        >
          <SelectTrigger
            id={id}
            className="min-h-11 sm:min-h-8"
            aria-invalid={Boolean(error)}
            aria-errormessage={errorId}
            aria-describedby={errorId}
          >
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
          id={id}
          inputMode={inputMode}
          className="min-h-11 font-mono sm:min-h-8"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-errormessage={errorId}
          aria-describedby={errorId}
        />
      )}
      {error && (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

type Props = {
  value: FiscalParameters;
  onChange: (field: Entry, value: string) => void;
  errorFor: (field: Entry) => string | undefined;
  issTaxation: string;
  operatorPercentage: number | null;
  issTaxationField: ReactNode;
  issWithholdingField: ReactNode;
  disabled: boolean;
};

export function ContractNfseTaxParameters({
  value,
  onChange,
  errorFor,
  issTaxation,
  operatorPercentage,
  issTaxationField,
  issWithholdingField,
  disabled,
}: Props) {
  const id = useId();
  const [overridePercentage, setOverridePercentage] = useState(
    Boolean(value.approximateTaxPercentage),
  );
  const operatorRate =
    operatorPercentage === null
      ? "Percentual a definir na empresa operadora"
      : new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 2 }).format(
          operatorPercentage / 100,
        );

  function field(key: Entry, label: string, options?: Options) {
    return (
      <ContractNfseParameterField
        label={label}
        value={value[key]}
        onChange={(next) => onChange(key, next)}
        disabled={disabled}
        error={errorFor(key)}
        options={options}
        inputMode={key === "issRate" || key === "approximateTaxPercentage" ? "decimal" : "numeric"}
      />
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
        "ISSQN",
        <>
          {issTaxationField}
          {issTaxation === "1" && field("issRate", "Alíquota do ISSQN (%)")}
          {issTaxation === "2" &&
            field("issImmunity", "Tipo de imunidade do ISSQN", immunityOptions)}
          {field("issSuspension", "Suspensão da exigibilidade do ISSQN", [
            ["1", "Decisão judicial"],
            ["2", "Processo administrativo"],
          ])}
          {value.issSuspension && field("issSuspensionProcess", "Número do processo de suspensão")}
          {issWithholdingField}
          {field("municipalBenefit", "Identificador do benefício municipal")}
        </>,
      )}
      {section(
        "IBS/CBS",
        <>
          {field("purpose", "Finalidade da NFS-e", [["0", "Regular"]])}
          {field("finalConsumer", "Operação de consumo pessoal", [
            ["0", "Não"],
            ["1", "Sim"],
          ])}
          {field("presumedCredit", "Código de classificação do crédito presumido")}
          {field("regularCst", "Código de Situação Tributária da tributação regular")}
          {field(
            "regularClassification",
            "Código de Classificação Tributária da tributação regular",
          )}
        </>,
      )}
      {section(
        "Outros tributos",
        <>
          {field("pisCofinsCst", "Situação Tributária do PIS/COFINS")}
          {field("pisCofinsWithholding", "Tipo de retenção do PIS/COFINS/CSLL", retentionOptions)}
        </>,
      )}
      {section(
        "Valor aproximado dos tributos",
        <>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + "-origin"}>Origem da alíquota</Label>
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
              <span className="text-sm font-medium">Alíquota no Simples Nacional</span>
              <p className="text-sm text-muted-foreground">{operatorRate}</p>
            </div>
          ) : (
            field("approximateTaxPercentage", "Alíquota no Simples Nacional (%)")
          )}
        </>,
      )}
    </>
  );
}
