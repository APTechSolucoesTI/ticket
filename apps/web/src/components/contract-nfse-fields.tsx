import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  contractNfseSchema,
  getMissingContractNfseFields,
  type ContractNfseForm,
} from "@/lib/contract-nfse";

const fiscalCodes = [
  { field: "nfse_national_tax_code", label: "Código de tributação nacional", length: 6 },
  { field: "nfse_municipal_tax_code", label: "Código de tributação municipal", length: 3 },
  { field: "nfse_nbs_code", label: "Código NBS", length: 9 },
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
  location: "brazil" | "abroad";
  onLocationChange: (location: "brazil" | "abroad") => void;
  onChange: (patch: Partial<ContractNfseForm>) => void;
  disabled: boolean;
  showErrors: boolean;
};

export function ContractNfseFields({
  value,
  location,
  onLocationChange,
  onChange,
  disabled,
  showErrors,
}: Props) {
  const id = useId();
  const validation = contractNfseSchema.safeParse(value);
  const missing = getMissingContractNfseFields(value);
  const issues = validation.success ? [] : validation.error.issues;
  const errorFor = (field: keyof ContractNfseForm) =>
    showErrors ? issues.find((issue) => issue.path[0] === field)?.message : undefined;
  const descriptionError = errorFor("nfse_service_description");
  const locationField =
    location === "abroad" ? "nfse_service_country_code" : "nfse_service_municipality_code";
  const locationError = errorFor(locationField);
  const uf =
    value.nfse_service_municipality_code.length === 7
      ? ufByIbgePrefix[value.nfse_service_municipality_code.slice(0, 2)]
      : undefined;

  return (
    <fieldset
      disabled={disabled}
      className="col-span-full min-w-0 rounded-lg border border-border bg-card p-3 text-card-foreground"
    >
      <legend className="px-1 text-sm font-semibold">Pré-configuração de NFS-e</legend>
      {missing.length > 0 && (
        <p className="mb-3 text-xs text-muted-foreground" role="status">
          Configuração incompleta. Falta preencher {missing.join(", ")}.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fiscalCodes.map(({ field, label, length }) => {
          const error = errorFor(field);
          return (
            <div key={field} className="min-w-0 space-y-1">
              <Label htmlFor={`${id}-${field}`}>{label}</Label>
              <Input
                id={`${id}-${field}`}
                inputMode="numeric"
                maxLength={length}
                className="min-h-11 font-mono sm:min-h-8"
                value={value[field]}
                onChange={(event) => onChange({ [field]: event.target.value })}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-${field}-error` : undefined}
              />
              {error && (
                <p id={`${id}-${field}-error`} className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
          );
        })}

        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-location`}>Local da prestação</Label>
          <Select
            value={location}
            onValueChange={(next) => onLocationChange(next === "abroad" ? "abroad" : "brazil")}
            disabled={disabled}
          >
            <SelectTrigger id={`${id}-location`} className="min-h-11 sm:min-h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="brazil">Brasil</SelectItem>
              <SelectItem value="abroad">Exterior</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-location-code`}>
            {location === "brazil" ? "Código IBGE do município" : "Código ISO do país"}
          </Label>
          <Input
            key={locationField}
            id={`${id}-location-code`}
            inputMode={location === "brazil" ? "numeric" : "text"}
            maxLength={location === "brazil" ? 7 : 2}
            className="min-h-11 font-mono sm:min-h-8"
            value={value[locationField]}
            onChange={(event) => onChange({ [locationField]: event.target.value })}
            aria-invalid={Boolean(locationError)}
            aria-describedby={`${id}-location-hint`}
          />
          <p
            id={`${id}-location-hint`}
            className={locationError ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
          >
            {locationError ??
              (location === "brazil" ? (uf ? `UF: ${uf}` : "7 dígitos") : "2 letras, como US")}
          </p>
        </div>

        {issFields.map(({ field, label, options }) => (
          <div key={field} className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-${field}`}>{label}</Label>
            <Select
              value={value[field] || "unset"}
              onValueChange={(next) => onChange({ [field]: next === "unset" ? "" : next })}
              disabled={disabled}
            >
              <SelectTrigger id={`${id}-${field}`} className="min-h-11 sm:min-h-8">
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
        ))}

        <div className="col-span-full min-w-0 space-y-1">
          <Label htmlFor={`${id}-description`}>Descrição padrão do serviço</Label>
          <Textarea
            id={`${id}-description`}
            rows={3}
            maxLength={2000}
            className="text-xs"
            value={value.nfse_service_description}
            onChange={(event) => onChange({ nfse_service_description: event.target.value })}
            aria-invalid={Boolean(descriptionError)}
            aria-describedby={descriptionError ? `${id}-description-error` : undefined}
          />
          {descriptionError && (
            <p id={`${id}-description-error`} className="text-xs text-destructive">
              {descriptionError}
            </p>
          )}
        </div>
      </div>
    </fieldset>
  );
}
