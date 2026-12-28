import { z } from "zod";
import { SERVICE_INVOICE_BILLING_TYPE } from "./contract-nfse.ts";

function optionalCode(pattern: RegExp, message: string) {
  return z
    .string()
    .trim()
    .refine((value) => !value || pattern.test(value), message);
}

export const optionalFiscalPercentage = z
  .string()
  .trim()
  .transform((value) => value.replace(",", ".").replace(/^0+(?=[0-9])/, ""))
  .refine(
    (value) => !value || (/^[0-9]{1,3}(?:\.[0-9]{1,2})?$/.test(value) && Number(value) <= 100),
    "Informe um percentual entre 0 e 100 com até duas casas decimais.",
  );

export const nfseRegimes = {
  "1": "Fora do Simples Nacional",
  "2": "Simples Nacional — MEI",
  "3": "Simples Nacional — ME/EPP",
} as const;

export const fiscalParametersSchema = z.object({
  issRate: optionalFiscalPercentage.refine(
    (value) => !value || Number(value) < 10,
    "Informe uma alíquota inferior a 10% para este campo do leiaute.",
  ),
  issImmunity: z.enum(["", "0", "1", "2", "3", "4", "5"]),
  issSuspension: z.enum(["", "1", "2"]),
  issSuspensionProcess: optionalCode(/^[0-9]{30}$/, "Informe os 30 dígitos do número do processo."),
  municipalBenefit: optionalCode(/^[0-9]{14}$/, "Informe os 14 dígitos do benefício municipal."),
  pisCofinsCst: optionalCode(
    /^(0[0-9]|49|5[0-6]|6[0-7]|7[0-5]|9[89])$/,
    "Informe um CST de PIS/Cofins previsto no leiaute.",
  ),
  pisCofinsWithholding: optionalCode(/^[0-9]$/, "Informe o código de retenção de 0 a 9."),
  approximateTaxPercentage: optionalFiscalPercentage,
  ibsCbsCst: optionalCode(/^[0-9]{3}$/, "Informe os 3 dígitos do CST de IBS/CBS."),
  ibsCbsClassification: optionalCode(/^[0-9]{6}$/, "Informe os 6 dígitos da classificação."),
  ibsCbsOperation: optionalCode(/^[0-9]{6}$/, "Informe os 6 dígitos do indicador da operação."),
  purpose: z.enum(["", "0"]),
  finalConsumer: z.enum(["", "0", "1"]),
  recipient: z.enum(["", "0", "1"]),
  presumedCredit: optionalCode(/^[0-9]{2}$/, "Informe os 2 dígitos do crédito presumido."),
  regularCst: optionalCode(/^[0-9]{3}$/, "Informe os 3 dígitos do CST da tributação regular."),
  regularClassification: optionalCode(
    /^[0-9]{6}$/,
    "Informe os 6 dígitos da classificação regular.",
  ),
});

export type FiscalParameters = z.input<typeof fiscalParametersSchema>;

export const emptyFiscalParameters: FiscalParameters = {
  issRate: "",
  issImmunity: "",
  issSuspension: "",
  issSuspensionProcess: "",
  municipalBenefit: "",
  pisCofinsCst: "",
  pisCofinsWithholding: "",
  approximateTaxPercentage: "",
  ibsCbsCst: "",
  ibsCbsClassification: "",
  ibsCbsOperation: "",
  purpose: "",
  finalConsumer: "",
  recipient: "",
  presumedCredit: "",
  regularCst: "",
  regularClassification: "",
};

export function readFiscalParameters(stored: unknown): FiscalParameters {
  const parsed = fiscalParametersSchema.partial().safeParse(stored);
  return parsed.success ? { ...emptyFiscalParameters, ...parsed.data } : emptyFiscalParameters;
}

export function fiscalParametersForBilling(billingType: string, form: FiscalParameters) {
  if (billingType !== SERVICE_INVOICE_BILLING_TYPE) return null;
  const entries = Object.entries(form).filter(([, value]) => value !== "");
  return entries.length ? Object.fromEntries(entries) : null;
}

export const descriptionVariables = {
  COMPETENCIA: "competência",
  VENCIMENTO: "vencimento",
  VALOR_MEDICAO: "valor da medição",
  QTDE_VINCULADA: "Qtde Vinculada",
} as const;

export const linkedEquipmentQuantityToken = "{QTDE_VINCULADA}";

type DescriptionVariable = keyof typeof descriptionVariables;

export function renderNfseDescription(
  template: string,
  values: Partial<Record<DescriptionVariable, string>>,
): string {
  return template.replace(
    /\{(COMPETENCIA|VENCIMENTO|VALOR_MEDICAO|QTDE_VINCULADA)\}/g,
    (token: string, name: DescriptionVariable) => values[name] ?? token,
  );
}
