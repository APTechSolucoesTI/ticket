import assert from "node:assert/strict";
import test from "node:test";
import * as catalog from "../../apps/web/src/lib/permission-catalog.ts";
import { getUserFacingError } from "../../apps/web/src/lib/user-facing-error.ts";

const companyId = "bc400000-0000-4000-8000-000000000001";
const equipmentId = "bc400000-0000-4000-8000-000000000002";
const ticketId = "bc400000-0000-4000-8000-000000000003";

test("the vault route and permissions settings share the vault catalog entry", () => {
  assert.equal(catalog.moduleForRoute("/password-vault"), "cofre_senhas");
  assert.equal(catalog.moduleLabel("cofre_senhas"), "Cofre de Senhas");
  assert.deepEqual(catalog.moduleMeta("cofre_senhas").actions, [
    "view",
    "create",
    "edit",
    "reveal",
    "delete",
    "audit",
  ]);
  assert.equal(
    catalog.isModuleLocked("cofre_senhas", () => false),
    true,
  );
});

test("vault entry points require view of every referenced module", () => {
  const has =
    (...modules) =>
    (module, action) =>
      action === "view" && modules.includes(module);
  assert.equal(catalog.canViewPasswordVault(has("clientes")), false);
  assert.equal(catalog.canViewPasswordVault(has("cofre_senhas")), false);
  const basicView = has("cofre_senhas", "clientes");
  assert.equal(catalog.canViewPasswordVault(basicView, { companyId }), true);
  assert.equal(catalog.canViewPasswordVault(basicView, { companyId, equipmentId }), false);
  assert.equal(catalog.canViewPasswordVault(basicView, { companyId, ticketId }), false);
  assert.equal(
    catalog.canViewPasswordVault(has("cofre_senhas", "clientes", "equipamentos"), {
      companyId,
      equipmentId,
    }),
    true,
  );
  assert.equal(
    catalog.canViewPasswordVault(has("cofre_senhas", "clientes", "tickets"), {
      companyId,
      ticketId,
    }),
    true,
  );
});

test("vault URL rejects a malformed context instead of dropping the scope", async () => {
  const { passwordVaultSearchSchema } =
    await import("../../apps/web/src/lib/password-vault-context.ts");
  assert.deepEqual(passwordVaultSearchSchema.parse({}), {});
  assert.deepEqual(passwordVaultSearchSchema.parse({ companyId, equipmentId, ticketId }), {
    companyId,
    equipmentId,
    ticketId,
  });
  assert.equal(passwordVaultSearchSchema.safeParse({ companyId: "cliente" }).success, false);
  assert.equal(passwordVaultSearchSchema.safeParse({ companyId, equipmentId: 123 }).success, false);
  assert.equal(
    passwordVaultSearchSchema.safeParse({ companyId, ticketId: [ticketId] }).success,
    false,
  );
});

test("vault foreign key conflicts give the operator the corresponding remedy", () => {
  const conflict = (table, constraint) => ({
    code: "23503",
    message: `update or delete on table "${table}" violates foreign key constraint "${constraint}" on table "vault_entries"`,
  });
  assert.match(
    getUserFacingError(conflict("companies", "vault_entries_company_fk")),
    /remova ou transfira.*Cofre de Senhas/i,
  );
  assert.match(
    getUserFacingError(conflict("equipments", "vault_entries_equipment_fk")),
    /desvincule.*Cofre de Senhas/i,
  );
  assert.doesNotMatch(
    getUserFacingError(conflict("equipments", "equipment_owner_fk")),
    /Cofre de Senhas/,
  );
});
