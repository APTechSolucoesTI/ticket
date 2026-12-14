import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ContractNfseDescription } from "@/components/contract-nfse-description";
import { ContractNfseTaxParameters } from "@/components/contract-nfse-tax-parameters";
import {
  contractNfseSchema,
  getMissingContractNfseFields,
  type ContractNfseForm,
} from "@/lib/contract-nfse";
import { fiscalParametersSchema, type FiscalParameters } from "@/lib/contract-nfse-details";
import { AMERICANA_IBGE_CODE, getMunicipalTaxOptions } from "@/lib/nfse-municipal-tax";
// Anexo B da documentação técnica da NFS-e Nacional, edição de 22/01/2026.
import serviceCatalog from "@/lib/nfse-service-catalog.json";

const nationalDescriptions: Readonly<Record<string, string>> = serviceCatalog.national;

const fiscalCodes = [
  {
    field: "nfse_national_tax_code",
    label: "Código de tributação nacional",
    catalog: serviceCatalog.national,
  },
  { field: "nfse_nbs_code", label: "Código NBS", catalog: serviceCatalog.nbs },
] as const;

const issFields = [
  {
    field: "nfse_iss_taxation",
    label: "Tributação do ISS",
    options: [
      ["1", "Operação tributável"],
      ["2", "Imunidade"],
      ["3", "Exportação de serviço"],
      ["4", "Não incidência"],
    ],
  },
  {
    field: "nfse_iss_withholding",
    label: "Retenção do ISS",
    options: [
      ["1", "Não retido"],
      ["2", "Retido pelo tomador"],
      ["3", "Retido pelo intermediário"],
    ],
  },
] as const;

const ufByIbgePrefix: Readonly<Record<string, string>> = {
  "11": "RO",
  "12": "AC",
  "13": "AM",
  "14": "RR",
  "15": "PA",
  "16": "AP",
  "17": "TO",
  "21": "MA",
  "22": "PI",
  "23": "CE",
  "24": "RN",
  "25": "PB",
  "26": "PE",
  "27": "AL",
  "28": "SE",
  "29": "BA",
  "31": "MG",
  "32": "ES",
  "33": "RJ",
  "35": "SP",
  "41": "PR",
  "42": "SC",
  "43": "RS",
  "50": "MS",
  "51": "MT",
  "52": "GO",
  "53": "DF",
};

type Props = {
  value: ContractNfseForm;
  parameters: FiscalParameters;
  onParameterChange: (field: keyof FiscalParameters, value: string) => void;
  location: "brazil" | "abroad";
  onLocationChange: (location: "brazil" | "abroad") => void;
  onChange: (patch: Partial<ContractNfseForm>) => void;
  operator: string | undefined;
  operatorRegime: string | undefined;
  operatorPercentage: number | null;
  customer: string | undefined;
  disabled: boolean;
  showErrors: boolean;
};

export function ContractNfseFields({
  value,
  parameters,
  onParameterChange,
  location,
  onLocationChange,
  onChange,
  operator,
  operatorRegime,
  operatorPercentage,
  customer,
  disabled,
  showErrors,
}: Props) {
  const id = useId();
  const incidenceInput = useRef<HTMLInputElement>(null);
  const validation = contractNfseSchema.safeParse(value);
  const validParameters = fiscalParametersSchema.safeParse(parameters).success;
  const missing = getMissingContractNfseFields(value);
  const issues = validation.success ? [] : validation.error.issues;
  const [checked, setChecked] = useState(false);
  const visibleErrors = showErrors || checked;
  const errorFor = (field: keyof ContractNfseForm) =>
    visibleErrors ? issues.find((issue) => issue.path[0] === field)?.message : undefined;
  const locationField =
    location === "abroad" ? "nfse_service_country_code" : "nfse_service_municipality_code";
  const locationError = errorFor(locationField);
  const uf =
    value.nfse_service_municipality_code.length === 7
      ? ufByIbgePrefix[value.nfse_service_municipality_code.slice(0, 2)]
      : undefined;

  const incidenceCode = value.nfse_iss_incidence_municipality_code.trim();
  const nationalCode = value.nfse_national_tax_code.trim();
  const municipalCode = value.nfse_municipal_tax_code.trim();
  const isAmericana = incidenceCode === AMERICANA_IBGE_CODE;
  const municipalOptions = getMunicipalTaxOptions(incidenceCode, nationalCode);
  const selectedMunicipalOption = municipalOptions.find((option) => option.code === municipalCode);
  const incidenceError = errorFor("nfse_iss_incidence_municipality_code");
  const municipalError = errorFor("nfse_municipal_tax_code");
  const municipalHint = isAmericana
    ? selectedMunicipalOption
      ? (selectedMunicipalOption.description ?? nationalDescriptions[nationalCode])
      : municipalCode
        ? "Código gravado fora da lista disponível."
        : !/^[0-9]{6}$/.test(nationalCode)
          ? "Informe os 6 dígitos do código de tributação nacional."
          : municipalOptions.length
            ? "Selecione um código municipal, se aplicável."
            : "Nenhum código municipal disponível para este código nacional."
    : "Informe o código municipal, se aplicável.";

  const municipalFields = issFields.map(({ field, label, options }) => (
    <div key={field} className="min-w-0 space-y-1">
      <Label htmlFor={id + "-" + field}>{label}</Label>
      <Select
        value={value[field] || "unset"}
        onValueChange={(next) => {
          onChange({ [field]: next === "unset" ? "" : next });
          if (field === "nfse_iss_taxation") {
            if (next !== "1") onParameterChange("issRate", "");
            if (next !== "2") onParameterChange("issImmunity", "");
          }
        }}
        disabled={disabled}
      >
        <SelectTrigger id={id + "-" + field} className="min-h-11 sm:min-h-8">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="unset">A definir</SelectItem>
          {options.map(([option, text]) => (
            <SelectItem key={option} value={option}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  ));

  return (
    <div className="min-w-0 space-y-4">
      <header>
        <h2 className="text-base font-semibold tracking-tight">Configuração fiscal</h2>
        <p className="text-sm text-muted-foreground">
          Parâmetros para emissão das notas fiscais do contrato.
        </p>
      </header>
      <dl className="grid gap-3 rounded-lg border border-border bg-card p-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">Empresa operadora</dt>
          <dd className="text-sm font-semibold">{operator ?? "Selecione a empresa no Cadastro"}</dd>
          {operator && (
            <dd className="text-xs text-muted-foreground">
              {operatorRegime ?? "Regime tributário a definir"}
            </dd>
          )}
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Tomador</dt>
          <dd className="text-sm font-semibold">{customer ?? "Selecione o cliente no Cadastro"}</dd>
        </div>
      </dl>

      <fieldset disabled={disabled} className="min-w-0 rounded-lg border border-border p-3">
        <legend className="px-1 text-sm font-semibold">Serviço prestado</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {fiscalCodes.map(({ field, label, catalog }) => {
            const choices: Readonly<Record<string, string>> = catalog;
            const code = value[field].trim();
            const description = choices[code];
            const suggestions =
              code && !description
                ? Object.entries(choices)
                    .filter(([key]) => key.startsWith(code))
                    .slice(0, 12)
                : [];
            const error =
              errorFor(field) ??
              (checked && field === "nfse_national_tax_code" && !code
                ? "Informe o código de tributação nacional."
                : undefined);
            const fieldId = id + "-" + field;
            return (
              <div key={field} className="min-w-0 space-y-1">
                <Label htmlFor={fieldId}>
                  {label}
                  {field === "nfse_national_tax_code" ? " *" : ""}
                </Label>
                <Input
                  id={fieldId}
                  inputMode="numeric"
                  className="min-h-11 font-mono sm:min-h-8"
                  list={suggestions.length ? fieldId + "-codes" : undefined}
                  value={value[field]}
                  onChange={(event) => onChange({ [field]: event.target.value })}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error || description ? fieldId + "-hint" : undefined}
                />
                {suggestions.length > 0 && (
                  <datalist id={fieldId + "-codes"}>
                    {suggestions.map(([key, name]) => (
                      <option key={key} value={key}>
                        {name}
                      </option>
                    ))}
                  </datalist>
                )}
                {(error || description) && (
                  <p
                    id={fieldId + "-hint"}
                    className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
                  >
                    {error ?? description}
                  </p>
                )}
              </div>
            );
          })}
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + "-iss-incidence"}>
              Município de incidência do ISS (código IBGE)
            </Label>
            <Input
              ref={incidenceInput}
              id={id + "-iss-incidence"}
              inputMode="numeric"
              className="min-h-11 font-mono sm:min-h-8"
              value={value.nfse_iss_incidence_municipality_code}
              onChange={(event) =>
                onChange({ nfse_iss_incidence_municipality_code: event.target.value })
              }
              aria-invalid={Boolean(incidenceError)}
              aria-describedby={id + "-iss-incidence-hint"}
            />
            <p
              id={id + "-iss-incidence-hint"}
              className={
                incidenceError ? "text-xs text-destructive" : "text-xs text-muted-foreground"
              }
            >
              {incidenceError ?? (isAmericana ? "Americana/SP" : "Código IBGE de 7 dígitos.")}
            </p>
            {!isAmericana && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-8"
                onClick={() => {
                  onChange({ nfse_iss_incidence_municipality_code: AMERICANA_IBGE_CODE });
                  incidenceInput.current?.focus();
                }}
              >
                Usar Americana/SP
              </Button>
            )}
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={id + "-municipal-tax"}>Código de tributação municipal</Label>
            {isAmericana ? (
              <Select
                value={municipalCode || "unset"}
                onValueChange={(next) =>
                  onChange({ nfse_municipal_tax_code: next === "unset" ? "" : next })
                }
                disabled={disabled || (!municipalOptions.length && !municipalCode)}
              >
                <SelectTrigger
                  id={id + "-municipal-tax"}
                  className="min-h-11 sm:min-h-8"
                  aria-invalid={Boolean(municipalError)}
                  aria-describedby={id + "-municipal-tax-hint"}
                >
                  <SelectValue>{municipalCode || "Sem código municipal"}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unset">Sem código municipal</SelectItem>
                  {municipalCode && !selectedMunicipalOption && (
                    <SelectItem value={municipalCode} disabled>
                      {municipalCode} · Código gravado
                    </SelectItem>
                  )}
                  {municipalOptions.map(({ code, description }) => (
                    <SelectItem key={code} value={code}>
                      {code} · {description ?? nationalDescriptions[nationalCode]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                id={id + "-municipal-tax"}
                inputMode="numeric"
                className="min-h-11 font-mono sm:min-h-8"
                value={value.nfse_municipal_tax_code}
                onChange={(event) => onChange({ nfse_municipal_tax_code: event.target.value })}
                aria-invalid={Boolean(municipalError)}
                aria-describedby={id + "-municipal-tax-hint"}
              />
            )}
            <p
              id={id + "-municipal-tax-hint"}
              className={
                municipalError ? "text-xs text-destructive" : "text-xs text-muted-foreground"
              }
            >
              {municipalError ?? municipalHint}
            </p>
          </div>
        </div>
      </fieldset>

      <fieldset disabled={disabled} className="min-w-0 rounded-lg border border-border p-3">
        <legend className="px-1 text-sm font-semibold">Local da prestação</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={id + "-country"}>País da prestação</Label>
            <Select
              value={location}
              onValueChange={(next) => onLocationChange(next === "abroad" ? "abroad" : "brazil")}
              disabled={disabled}
            >
              <SelectTrigger id={id + "-country"} className="min-h-11 sm:min-h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="brazil">Brasil</SelectItem>
                <SelectItem value="abroad">Exterior</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={id + "-location-code"}>
              {location === "brazil" ? "Código IBGE do município" : "Código ISO do país"}
            </Label>
            <Input
              id={id + "-location-code"}
              inputMode={location === "brazil" ? "numeric" : "text"}
              className="min-h-11 font-mono sm:min-h-8"
              value={value[locationField]}
              onChange={(event) => onChange({ [locationField]: event.target.value })}
              aria-invalid={Boolean(locationError)}
              aria-describedby={id + "-location-hint"}
            />
            <p
              id={id + "-location-hint"}
              className={
                locationError ? "text-xs text-destructive" : "text-xs text-muted-foreground"
              }
            >
              {locationError ??
                (location === "brazil" ? (uf ? "UF: " + uf : "7 dígitos") : "2 letras, como US")}
            </p>
          </div>
        </div>
      </fieldset>

      <ContractNfseDescription
        value={value.nfse_service_description}
        onChange={(description) => onChange({ nfse_service_description: description })}
        disabled={disabled}
        error={errorFor("nfse_service_description")}
      />
      <ContractNfseTaxParameters
        value={parameters}
        onChange={onParameterChange}
        issTaxation={value.nfse_iss_taxation}
        municipalFields={municipalFields}
        operatorPercentage={operatorPercentage}
        disabled={disabled}
        showErrors={visibleErrors}
      />
      <div className="space-y-2">
        {checked && (
          <p role="status" className="text-sm text-muted-foreground">
            {!validation.success || !validParameters
              ? "Revise os campos indicados."
              : missing.length
                ? "Falta preencher " + missing.join(", ") + "."
                : "Os campos básicos foram preenchidos e os formatos são válidos."}
          </p>
        )}
        <Button type="button" variant="outline" onClick={() => setChecked(true)}>
          Validar configuração
        </Button>
      </div>
    </div>
  );
}
