import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptyFiscalParameters,
  fiscalParametersSchema,
  fiscalParametersForBilling,
  renderNfseDescription,
} from "../apps/web/src/lib/contract-nfse-details.ts";

test("saves optional fiscal parameters and preserves text codes", () => {
  const form = fiscalParametersSchema.parse({
    ...emptyFiscalParameters,
    pisCofinsCst: "00",
    approximateTaxPercentage: "10,40",
    ibsCbsCst: "000",
  });
  assert.deepEqual(fiscalParametersForBilling("service_invoice", form), {
    pisCofinsCst: "00",
    approximateTaxPercentage: "10.40",
    ibsCbsCst: "000",
  });
  assert.equal(fiscalParametersForBilling("simple_receipt", form), null);
  assert.equal(fiscalParametersForBilling("service_invoice", emptyFiscalParameters), null);
  assert.equal(fiscalParametersSchema.safeParse({ ...form, ibsCbsCst: "00" }).success, false);
  assert.equal(fiscalParametersSchema.safeParse({ ...form, approximateTaxPercentage: "100,01" }).success, false);
});

test("renders fiscal descriptions with amounts and dates without changing static text", () => {
  assert.equal(
    renderNfseDescription("Vencimento {VENCIMENTO}. Serviço {VALOR_MEDICAO}.", {
      COMPETENCIA: "12/2026",
      VENCIMENTO: "10/12/2026",
      VALOR_MEDICAO: "R$ 581,68",
    }),
    "Vencimento 10/12/2026. Serviço R$ 581,68.",
  );
  assert.equal(renderNfseDescription("Texto cadastrado", {}), "Texto cadastrado");
  assert.equal(renderNfseDescription("{COMPETENCIA}", {}), "{COMPETENCIA}");
});

test("renders the linked equipment quantity in every occurrence of the variable", () => {
  const template = "Equipamentos: {QTDE_VINCULADA} ({QTDE_VINCULADA})";
  assert.equal(renderNfseDescription(template, { QTDE_VINCULADA: "3" }), "Equipamentos: 3 (3)");
  assert.equal(renderNfseDescription("{QTDE_VINCULADA}", { QTDE_VINCULADA: "0" }), "0");
  assert.equal(renderNfseDescription("{QTDE_VINCULADA}", { QTDE_VINCULADA: "" }), "");
  assert.equal(renderNfseDescription("{QTDE_VINCULADA}", {}), "{QTDE_VINCULADA}");
});
