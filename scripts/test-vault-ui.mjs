import assert from "node:assert/strict";
import { test } from "node:test";
import { webcrypto } from "node:crypto";
import {
  buildVaultPath,
  expiryStatus,
  generateVaultPassword,
  protectedUpdate,
  requestGuard,
} from "../apps/web/src/components/vault/vault-model.ts";

test("vault list queries carry the ticket context and keep filter data in its own parameter", () => {
  const path = buildVaultPath("/vault/entries", {
    companyId: "company",
    equipmentId: undefined,
    ticketId: "ticket",
    title: " Rede & portão ",
    tag: "",
    page: 1,
  });
  assert.equal(
    path,
    "/vault/entries?companyId=company&ticketId=ticket&title=Rede+%26+port%C3%A3o&page=1",
  );
});

test("a blank edit preserves protected fields and an explicit removal sends null", () => {
  assert.deepEqual(
    protectedUpdate(
      { login: "", secret: "", notes: "", removals: { notes: true } },
      {
        has_login: true,
        has_secret: true,
        has_notes: true,
      },
    ),
    { patch: { notes: null }, valid: true },
  );
});

test("removing the last secret or notes is rejected before submission", () => {
  assert.deepEqual(
    protectedUpdate(
      { login: "new login", secret: "", notes: "", removals: { secret: true } },
      {
        has_login: false,
        has_secret: true,
        has_notes: false,
      },
    ),
    { patch: { login: "new login", secret: null }, valid: false },
  );
});

test("a generated password contains each selected group at the requested length", () => {
  const value = generateVaultPassword(32, ["lower", "upper", "numbers"], webcrypto);
  assert.match(value, /^[A-Za-z0-9]{32}$/);
  assert.match(value, /[a-z]/);
  assert.match(value, /[A-Z]/);
  assert.match(value, /[0-9]/);
});

test("the generator rejects an empty selection", () => {
  assert.throws(() => generateVaultPassword(32, [], webcrypto), RangeError);
});

test("the generator discards random bytes outside the largest even alphabet partition", () => {
  const bytes = [255, 1, 2, ...Array(16).fill(0)];
  const random = {
    getRandomValues(buffer) {
      buffer[0] = bytes.shift() ?? 0;
      return buffer;
    },
  };
  assert.equal(generateVaultPassword(8, ["lower"], random), "bcaaaaaa");
});

test("civil expiry treats today as near expiry and the previous day as expired", () => {
  const today = new Date(2026, 11, 7, 15, 30);
  for (const [date, expected] of [
    [null, "none"],
    ["2026-12-06", "expired"],
    ["2026-12-07", "soon"],
    ["2027-01-06", "soon"],
    ["2027-01-07", "valid"],
  ])
    assert.equal(expiryStatus(date, today), expected);
});

test("civil expiry switches days at midnight in São Paulo", () => {
  assert.equal(expiryStatus("2026-12-07", new Date("2026-12-08T02:59:59Z")), "soon");
  assert.equal(expiryStatus("2026-12-07", new Date("2026-12-08T03:00:00Z")), "expired");
});

test("an invalidated or changed session cannot use a late protected response", () => {
  const guard = requestGuard();
  let session = "session-a";
  const first = guard.start(() => session);
  assert.equal(first(), true);
  guard.invalidate();
  assert.equal(first(), false);
  const second = guard.start(() => session);
  session = "session-b";
  assert.equal(second(), false);
  assert.equal(guard.start(() => null)(), false);
});
