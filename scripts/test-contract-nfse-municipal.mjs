import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyContractNfsePatch,
  contractNfseSchema,
  emptyContractNfse,
  toContractNfseValues,
} from "../apps/web/src/lib/contract-nfse.ts";
import {
  AMERICANA_IBGE_CODE,
  getMunicipalTaxOptions,
} from "../apps/web/src/lib/nfse-municipal-tax.ts";

test("filters municipal codes by incidence and national code", () => {
  const codes = (city, national) => getMunicipalTaxOptions(city, national).map(({ code }) => code);
  assert.deepEqual(codes(AMERICANA_IBGE_CODE, "010701"), ["001", "008"]);
  assert.deepEqual(codes(AMERICANA_IBGE_CODE, "160201"), ["035", "036", "037", "038", "039", "040"]);
  assert.deepEqual(codes(AMERICANA_IBGE_CODE, "010501"), []);
  assert.deepEqual(codes("3526902", "010701"), []);
  assert.deepEqual(codes("", "010701"), []);
  assert.deepEqual(codes(AMERICANA_IBGE_CODE, ""), []);
});

test("does not prefill when filters change, even for a single matching code", () => {
  const selected = applyContractNfsePatch(emptyContractNfse, {
    nfse_iss_incidence_municipality_code: AMERICANA_IBGE_CODE,
    nfse_national_tax_code: "010701",
  });
  assert.equal(selected.nfse_municipal_tax_code, "");
  const withCode = applyContractNfsePatch(selected, { nfse_municipal_tax_code: "008" });
  assert.equal(withCode.nfse_municipal_tax_code, "008");
  assert.equal(applyContractNfsePatch(withCode, { nfse_national_tax_code: "020101" }).nfse_municipal_tax_code, "");
  assert.equal(applyContractNfsePatch(withCode, { nfse_iss_incidence_municipality_code: "3526902" }).nfse_municipal_tax_code, "");
  assert.equal(applyContractNfsePatch(withCode, { nfse_service_municipality_code: "3526902" }).nfse_municipal_tax_code, "008");
  assert.equal(applyContractNfsePatch(withCode, { nfse_national_tax_code: "010701 " }).nfse_municipal_tax_code, "008");
});

test("persists incidence separately from the place of service and clears it on billing change", () => {
  const values = contractNfseSchema.parse({
    ...emptyContractNfse,
    nfse_iss_incidence_municipality_code: AMERICANA_IBGE_CODE,
    nfse_service_municipality_code: "3526902",
  });
  assert.equal(toContractNfseValues("service_invoice", values).nfse_iss_incidence_municipality_code, "3501608");
  assert.equal(toContractNfseValues("service_invoice", values).nfse_service_municipality_code, "3526902");
  assert.equal(toContractNfseValues("invoice", values).nfse_iss_incidence_municipality_code, null);
  assert.equal(contractNfseSchema.safeParse({ ...values, nfse_iss_incidence_municipality_code: "350160" }).success, false);
});
