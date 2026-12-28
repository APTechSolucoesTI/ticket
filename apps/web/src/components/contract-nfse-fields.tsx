import { useEffect, useId, useRef, useState } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ContractNfseCodeSelect } from "@/components/contract-nfse-code-select";
import { ContractNfseDescription } from "@/components/contract-nfse-description";
import {
  ContractNfseParameterField,
  ContractNfseTaxParameters,
} from "@/components/contract-nfse-tax-parameters";
import {
  contractNfseSchema,
  getMissingContractNfseFields,
  type ContractNfseForm,
} from "@/lib/contract-nfse";
import { fiscalParametersSchema, type FiscalParameters } from "@/lib/contract-nfse-details";
// API de Localidades do IBGE, consultada em 15/12/2026.
// https://servicodados.ibge.gov.br/api/v1/localidades/municipios
import municipalityCatalog from "@/lib/ibge-municipalities.json";
import { ibsCbsCstCatalog } from "@/lib/nfse-ibs-cbs-cst";
import { AMERICANA_IBGE_CODE, getMunicipalTaxOptions } from "@/lib/nfse-municipal-tax";
// Anexo B da documentação técnica da NFS-e Nacional, edição de 22/01/2026.
import serviceCatalog from "@/lib/nfse-service-catalog.json";

const nationalDescriptions: Readonly<Record<string, string>> = serviceCatalog.national;

const codeAndDescription = (code: string, description: string) => code + " - " + description;
const nationalCodeAndDescription = (code: string, description: string) =>
  codeAndDescription(code.replace(/^(\d{2})(\d{2})(\d{2})$/, "$1.$2.$3"), description);

const nbsCodeAndDescription = (code: string, description: string) =>
  codeAndDescription(code.replace(/^(\d)(\d{4})(\d{2})(\d{2})$/, "$1.$2.$3.$4"), description);

const issFields = [
  {
    field: "nfse_iss_taxation",
    label: "Tributação do ISSQN sobre o serviço prestado",
    options: [
      ["1", "Operação tributável"],
      ["2", "Imunidade"],
      ["3", "Exportação de serviço"],
      ["4", "Não incidência"],
    ],
  },
  {
    field: "nfse_iss_withholding",
    label: "Retenção do ISSQN pelo tomador ou intermediário",
    options: [
      ["1", "Não retido"],
      ["2", "Retido pelo tomador"],
      ["3", "Retido pelo intermediário"],
    ],
  },
] as const;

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
  linkedEquipmentCount?: number | null;
  disabled: boolean;
  validationAttempt: number;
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
  linkedEquipmentCount,
  disabled,
  validationAttempt,
}: Props) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const errorAnchor = useRef<HTMLElement>(null);
  const [feedback, setFeedback] = useState<{ attempt: number; message: string } | null>(null);
  const validation = contractNfseSchema.safeParse(value);
  const parameterValidation = fiscalParametersSchema.safeParse(parameters);
  const requiredErrors = new Map<keyof ContractNfseForm, string>(
    getMissingContractNfseFields(value, location),
  );
  const issues = validation.success ? [] : validation.error.issues;
  const errorFor = (field: keyof ContractNfseForm) =>
    validationAttempt
      ? (issues.find((issue) => issue.path[0] === field)?.message ?? requiredErrors.get(field))
      : undefined;
  const parameterErrorFor = (field: keyof FiscalParameters) =>
    validationAttempt && !parameterValidation.success
      ? parameterValidation.error.issues.find((issue) => issue.path[0] === field)?.message
      : undefined;

  useEffect(() => {
    if (!validationAttempt) return;
    const frame = requestAnimationFrame(() => {
      const field = panel.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (!field) return;
      field.focus();
      errorAnchor.current = field;
      const errorId = field.getAttribute("aria-errormessage");
      const message = errorId && document.getElementById(errorId)?.textContent;
      setFeedback({
        attempt: validationAttempt,
        message: message || "Revise os campos indicados antes de salvar o contrato.",
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [validationAttempt]);

  const locationField =
    location === "abroad" ? "nfse_service_country_code" : "nfse_service_municipality_code";
  const locationError = errorFor(locationField);

  const incidenceCode = value.nfse_iss_incidence_municipality_code.trim();
  const nationalCode = value.nfse_national_tax_code.trim();
  const municipalCode = value.nfse_municipal_tax_code.trim();
  const isAmericana = incidenceCode === AMERICANA_IBGE_CODE;
  const municipalOptions = getMunicipalTaxOptions(incidenceCode, nationalCode);
  const municipalCatalog = Object.fromEntries(
    municipalOptions.map(({ code, description }) => [
      code,
      description ?? nationalDescriptions[nationalCode],
    ]),
  );
  const incidenceError = errorFor("nfse_iss_incidence_municipality_code");
  const municipalError = errorFor("nfse_municipal_tax_code");
  const municipalHelp =
    !municipalOptions.length && !municipalCode
      ? /^[0-9]{6}$/.test(nationalCode)
        ? "Nenhum código municipal disponível para este código nacional."
        : "Selecione o Código de Tributação Nacional para consultar os códigos municipais."
      : undefined;

  const [issTaxationField, issWithholdingField] = issFields.map(({ field, label, options }) => {
    const fieldId = id + "-" + field;
    const error = errorFor(field);
    return (
      <div key={field} className="min-w-0 space-y-1">
        <Label htmlFor={fieldId}>{label}</Label>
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
          <SelectTrigger
            id={fieldId}
            className="min-h-11 sm:min-h-8"
            aria-invalid={Boolean(error)}
            aria-errormessage={error ? fieldId + "-error" : undefined}
            aria-describedby={error ? fieldId + "-error" : undefined}
          >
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
        {error && (
          <p id={fieldId + "-error"} className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    );
  });

  return (
    <div ref={panel} className="min-w-0 space-y-6" onInput={() => setFeedback(null)}>
      <header>
        <h2 className="text-base font-semibold tracking-tight">Configuração fiscal</h2>
        <p className="text-sm text-muted-foreground">
          Parâmetros para emissão das notas fiscais do contrato.
        </p>
      </header>
      <section aria-labelledby={id + "-people"} className="space-y-3">
        <h3 id={id + "-people"} className="text-base font-semibold tracking-tight">
          Pessoas
        </h3>
        <dl className="grid gap-3 rounded-lg border border-border bg-card p-3 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Emitente da NFS-e</dt>
            <dd className="text-sm font-semibold">
              {operator ?? "Selecione a empresa no Cadastro"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Tomador/adquirente do serviço</dt>
            <dd className="text-sm font-semibold">
              {customer ?? "Selecione o cliente no Cadastro"}
            </dd>
          </div>
          {operator && (
            <div>
              <dt className="text-xs text-muted-foreground">Opção no Simples Nacional</dt>
              <dd className="text-sm">{operatorRegime ?? "A definir"}</dd>
            </div>
          )}
        </dl>
        <fieldset className="min-w-0 rounded-lg border border-border p-3">
          <legend className="px-1 text-sm font-semibold">Destinatário do serviço</legend>
          <div className="sm:max-w-md">
            <ContractNfseParameterField
              label="Para fins de apuração do IBS/CBS, o destinatário é o próprio adquirente?"
              value={parameters.recipient}
              onChange={(next) => onParameterChange("recipient", next)}
              disabled={disabled}
              error={parameterErrorFor("recipient")}
              options={[
                ["0", "Sim"],
                ["1", "Não"],
              ]}
            />
          </div>
        </fieldset>
      </section>

      <section aria-labelledby={id + "-service"} className="space-y-3">
        <h3 id={id + "-service"} className="text-base font-semibold tracking-tight">
          Serviço
        </h3>
        <fieldset disabled={disabled} className="min-w-0 rounded-lg border border-border p-3">
          <legend className="px-1 text-sm font-semibold">
            Local do fornecimento/prestação do serviço
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={id + "-country"}>País</Label>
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
            {location === "brazil" ? (
              <ContractNfseCodeSelect
                id={id + "-location-code"}
                label="Município da prestação (código IBGE)"
                catalog={municipalityCatalog}
                value={value.nfse_service_municipality_code}
                onChange={(code) => onChange({ nfse_service_municipality_code: code })}
                formatLabel={codeAndDescription}
                searchPlaceholder="Buscar município por nome ou código…"
                requiredMark
                disabled={disabled}
                error={locationError}
              />
            ) : (
              <div className="space-y-1">
                <Label htmlFor={id + "-location-code"}>Código ISO do país *</Label>
                <Input
                  id={id + "-location-code"}
                  className="min-h-11 font-mono sm:min-h-8"
                  value={value.nfse_service_country_code}
                  onChange={(event) => onChange({ nfse_service_country_code: event.target.value })}
                  aria-invalid={Boolean(locationError)}
                  aria-errormessage={locationError ? id + "-location-hint" : undefined}
                  aria-describedby={id + "-location-hint"}
                />
                <p
                  id={id + "-location-hint"}
                  className={
                    locationError ? "text-xs text-destructive" : "text-xs text-muted-foreground"
                  }
                >
                  {locationError ?? "2 letras, como US"}
                </p>
              </div>
            )}
          </div>
        </fieldset>
        <fieldset disabled={disabled} className="min-w-0 rounded-lg border border-border p-3">
          <legend className="px-1 text-sm font-semibold">Serviço/fornecimento prestado</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2">
              <ContractNfseCodeSelect
                id={id + "-nfse_national_tax_code"}
                label="Código de Tributação Nacional"
                catalog={serviceCatalog.national}
                formatLabel={nationalCodeAndDescription}
                value={value.nfse_national_tax_code}
                onChange={(code) => onChange({ nfse_national_tax_code: code })}
                requiredMark
                disabled={disabled}
                error={errorFor("nfse_national_tax_code")}
              />
            </div>
            {isAmericana ? (
              <ContractNfseCodeSelect
                id={id + "-municipal-tax"}
                label="Código de Tributação Municipal"
                catalog={municipalCatalog}
                value={municipalCode}
                onChange={(code) => onChange({ nfse_municipal_tax_code: code })}
                formatLabel={codeAndDescription}
                emptyLabel="Sem código municipal"
                disabled={disabled || (!municipalOptions.length && !municipalCode)}
                error={municipalError}
                help={municipalHelp}
              />
            ) : (
              <div className="min-w-0 space-y-1">
                <Label htmlFor={id + "-municipal-tax"}>Código de Tributação Municipal</Label>
                <Input
                  id={id + "-municipal-tax"}
                  inputMode="numeric"
                  className="min-h-11 font-mono sm:min-h-8"
                  value={value.nfse_municipal_tax_code}
                  onChange={(event) => onChange({ nfse_municipal_tax_code: event.target.value })}
                  aria-invalid={Boolean(municipalError)}
                  aria-errormessage={municipalError ? id + "-municipal-tax-hint" : undefined}
                  aria-describedby={id + "-municipal-tax-hint"}
                />
                <p
                  id={id + "-municipal-tax-hint"}
                  className={
                    municipalError ? "text-xs text-destructive" : "text-xs text-muted-foreground"
                  }
                >
                  {municipalError ??
                    (incidenceCode
                      ? "Informe o código municipal, se aplicável."
                      : "Selecione o município de incidência para consultar os códigos disponíveis.")}
                </p>
              </div>
            )}
            <ContractNfseCodeSelect
              id={id + "-iss-incidence"}
              label="Município de incidência do ISSQN"
              catalog={municipalityCatalog}
              value={incidenceCode}
              onChange={(code) => onChange({ nfse_iss_incidence_municipality_code: code })}
              formatLabel={codeAndDescription}
              searchPlaceholder="Buscar município por nome ou código…"
              disabled={disabled}
              error={incidenceError}
            />
            <div className="min-w-0 sm:col-span-2">
              <ContractNfseCodeSelect
                id={id + "-nfse_nbs_code"}
                label="Item da NBS correspondente ao serviço/fornecimento prestado"
                catalog={serviceCatalog.nbs}
                formatLabel={nbsCodeAndDescription}
                requiredMark
                value={value.nfse_nbs_code}
                onChange={(code) => onChange({ nfse_nbs_code: code })}
                disabled={disabled}
                error={errorFor("nfse_nbs_code")}
              />
            </div>
            <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2 lg:grid-cols-3">
              <ContractNfseCodeSelect
                id={id + "-ibsCbsCst"}
                label="Código de Situação Tributária (IBS/CBS)"
                catalog={ibsCbsCstCatalog}
                value={parameters.ibsCbsCst}
                onChange={(code) => onParameterChange("ibsCbsCst", code)}
                disabled={disabled}
                error={parameterErrorFor("ibsCbsCst")}
              />
              <ContractNfseParameterField
                label="Código de Classificação Tributária (IBS/CBS)"
                value={parameters.ibsCbsClassification}
                onChange={(next) => onParameterChange("ibsCbsClassification", next)}
                disabled={disabled}
                error={parameterErrorFor("ibsCbsClassification")}
              />
              <ContractNfseParameterField
                label="Código indicador da operação"
                value={parameters.ibsCbsOperation}
                onChange={(next) => onParameterChange("ibsCbsOperation", next)}
                disabled={disabled}
                error={parameterErrorFor("ibsCbsOperation")}
              />
            </div>
          </div>
        </fieldset>
        <ContractNfseDescription
          value={value.nfse_service_description}
          linkedEquipmentCount={linkedEquipmentCount}
          onChange={(description) => onChange({ nfse_service_description: description })}
          disabled={disabled}
          error={errorFor("nfse_service_description")}
        />
      </section>

      <section aria-labelledby={id + "-values"} className="space-y-3">
        <h3 id={id + "-values"} className="text-base font-semibold tracking-tight">
          Valores
        </h3>
        <ContractNfseTaxParameters
          value={parameters}
          onChange={onParameterChange}
          errorFor={parameterErrorFor}
          issTaxation={value.nfse_iss_taxation}
          issTaxationField={issTaxationField}
          issWithholdingField={issWithholdingField}
          operatorPercentage={operatorPercentage}
          disabled={disabled}
        />
      </section>

      {feedback?.attempt === validationAttempt && (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open) setFeedback(null);
          }}
        >
          <PopoverAnchor virtualRef={errorAnchor} />
          <PopoverContent
            role="alert"
            aria-label="Corrija a configuração da NFS-e"
            align="start"
            className="max-w-[calc(100vw-2rem)] border-destructive/40 p-3 text-sm"
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <p className="font-semibold text-destructive">Corrija a configuração da NFS-e</p>
            <p className="mt-1">{feedback.message}</p>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
