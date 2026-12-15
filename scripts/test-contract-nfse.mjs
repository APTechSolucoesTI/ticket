import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contractNfseSchema,
  emptyContractNfse,
  getMissingContractNfseFields,
  toContractNfseValues,
} from "../apps/web/src/lib/contract-nfse.ts";

const configuration = {
  ...emptyContractNfse,
  nfse_national_tax_code: "010701",
  nfse_municipal_tax_code: "008",
  nfse_nbs_code: "115013000",
  nfse_service_description: "Suporte técnico",
  nfse_service_municipality_code: "3501608",
  nfse_iss_taxation: "1",
  nfse_iss_withholding: "1",
};

test("checks required contract fields and preserves leading zeros in fiscal codes", () => {
  assert.equal(contractNfseSchema.safeParse(emptyContractNfse).success, true);
  const missing = getMissingContractNfseFields(emptyContractNfse, "brazil").map(([field]) => field);
  assert.deepEqual(missing, [
    "nfse_service_municipality_code", "nfse_national_tax_code", "nfse_nbs_code",
    "nfse_service_description", "nfse_iss_taxation", "nfse_iss_withholding",
  ]);
  assert.equal(getMissingContractNfseFields(emptyContractNfse, "abroad")[0][0], "nfse_service_country_code");
  assert.deepEqual(getMissingContractNfseFields(configuration, "brazil"), []);
  assert.equal(toContractNfseValues("service_invoice", configuration).nfse_municipal_tax_code, "008");
  assert.equal(toContractNfseValues("service_invoice", configuration).nfse_service_country_code, null);
});

test("resets every stored field for invoices and receipts", () => {
  for (const type of ["invoice", "simple_receipt"]) {
    const values = toContractNfseValues(type, configuration);
    assert.deepEqual(Object.keys(values), Object.keys(configuration));
    assert.ok(Object.values(values).every((value) => value === null));
  }
});

test("validates supplied codes, ISS and mutually exclusive locations", () => {
  for (const patch of [
    { nfse_national_tax_code: "10701" },
    { nfse_municipal_tax_code: "8" },
    { nfse_nbs_code: "11501300" },
    { nfse_service_municipality_code: "350160" },
    { nfse_service_country_code: "BR" },
    { nfse_service_country_code: "US" },
    { nfse_service_description: "x".repeat(2001) },
    { nfse_iss_taxation: "0" },
    { nfse_iss_withholding: "4" },
  ]) {
    assert.equal(contractNfseSchema.safeParse({ ...configuration, ...patch }).success, false);
  }
  const abroad = contractNfseSchema.parse({
    ...configuration,
    nfse_service_municipality_code: "",
    nfse_service_country_code: " us ",
  });
  assert.equal(abroad.nfse_service_country_code, "US");
  assert.deepEqual(getMissingContractNfseFields(abroad, "abroad"), []);
});
