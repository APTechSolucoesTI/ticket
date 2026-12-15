import { z } from "zod";

export const SERVICE_INVOICE_BILLING_TYPE = "service_invoice";

const optionalCode = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .refine((code) => !code || pattern.test(code), message);

export const contractNfseSchema = z
  .object({
    nfse_national_tax_code: optionalCode(/^[0-9]{6}$/, "Informe os 6 dígitos do código nacional."),
    nfse_municipal_tax_code: optionalCode(
      /^[0-9]{3}$/,
      "Informe os 3 dígitos do código municipal.",
    ),
    nfse_nbs_code: optionalCode(/^[0-9]{9}$/, "Informe os 9 dígitos do código NBS."),
    nfse_service_description: z.string().trim().max(2000, "Use até 2.000 caracteres na descrição."),
    nfse_service_municipality_code: optionalCode(
      /^[0-9]{7}$/,
      "Informe os 7 dígitos do código IBGE do município.",
    ),
    nfse_service_country_code: z
      .string()
      .trim()
      .toUpperCase()
      .refine(
        (code) => !code || (/^[A-Z]{2}$/.test(code) && code !== "BR"),
        "Informe o código ISO de um país estrangeiro com duas letras.",
      ),
    nfse_iss_incidence_municipality_code: optionalCode(
      /^[0-9]{7}$/,
      "Informe os 7 dígitos do código IBGE do município de incidência.",
    ),
    nfse_iss_taxation: z.enum(["", "1", "2", "3", "4"]),
    nfse_iss_withholding: z.enum(["", "1", "2", "3"]),
  })
  .refine((value) => !value.nfse_service_municipality_code || !value.nfse_service_country_code, {
    path: ["nfse_service_country_code"],
    message: "Informe o município ou o país da prestação.",
  });

export type ContractNfseForm = z.input<typeof contractNfseSchema>;
export type ContractNfseValues = {
  [Field in keyof ContractNfseForm]: ContractNfseForm[Field] | null;
};

export const emptyContractNfse: ContractNfseForm = {
  nfse_national_tax_code: "",
  nfse_municipal_tax_code: "",
  nfse_nbs_code: "",
  nfse_service_description: "",
  nfse_service_municipality_code: "",
  nfse_service_country_code: "",
  nfse_iss_incidence_municipality_code: "",
  nfse_iss_taxation: "",
  nfse_iss_withholding: "",
};

export function toContractNfseValues(
  billingType: string,
  form: ContractNfseForm,
): ContractNfseValues {
  const value = billingType === SERVICE_INVOICE_BILLING_TYPE ? form : emptyContractNfse;
  return {
    nfse_national_tax_code: value.nfse_national_tax_code || null,
    nfse_municipal_tax_code: value.nfse_municipal_tax_code || null,
    nfse_nbs_code: value.nfse_nbs_code || null,
    nfse_service_description: value.nfse_service_description || null,
    nfse_service_municipality_code: value.nfse_service_municipality_code || null,
    nfse_service_country_code: value.nfse_service_country_code || null,
    nfse_iss_incidence_municipality_code: value.nfse_iss_incidence_municipality_code || null,
    nfse_iss_taxation: value.nfse_iss_taxation || null,
    nfse_iss_withholding: value.nfse_iss_withholding || null,
  };
}

export function applyContractNfsePatch(
  current: ContractNfseForm,
  patch: Partial<ContractNfseForm>,
): ContractNfseForm {
  const next = { ...current, ...patch };
  const changedFilters =
    next.nfse_national_tax_code.trim() !== current.nfse_national_tax_code.trim() ||
    next.nfse_iss_incidence_municipality_code.trim() !==
      current.nfse_iss_incidence_municipality_code.trim();

  return changedFilters ? { ...next, nfse_municipal_tax_code: "" } : next;
}

export function getMissingContractNfseFields(
  form: ContractNfseForm,
  location: "brazil" | "abroad",
) {
  const place =
    location === "abroad"
      ? (["nfse_service_country_code", "Informe o código ISO do país da prestação."] as const)
      : (["nfse_service_municipality_code", "Selecione o município da prestação."] as const);
  const required = [
    place,
    ["nfse_national_tax_code", "Selecione o Código de Tributação Nacional."],
    ["nfse_nbs_code", "Selecione o item da NBS."],
    ["nfse_service_description", "Informe a descrição do serviço/fornecimento."],
    ["nfse_iss_taxation", "Selecione a tributação do ISSQN."],
    ["nfse_iss_withholding", "Selecione a retenção do ISSQN."],
  ] as const;

  return required.filter(([field]) => !form[field].trim());
}
