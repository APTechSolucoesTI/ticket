// Uses the node-server fixture build with VITE_SUPABASE_URL=https://fixture-supabase.example.test.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { startLocalApp } from "./local-app.mjs";

const toolsRequire = createRequire(
  new URL("../../node_modules/.cache/atomic-flow-tools/package.json", import.meta.url),
);
const { chromium } = toolsRequire(process.env.APTICKET_PLAYWRIGHT_MODULE || "playwright");
const jwt = createRequire(new URL("../../apps/web/package.json", import.meta.url))("jsonwebtoken");
const userId = "bc100000-0000-4000-8000-000000000001";
const tenantId = "bc200000-0000-4000-8000-000000000001";
const companyId = "bc400000-0000-4000-8000-000000000001";
const equipmentId = "bc400000-0000-4000-8000-000000000002";
const ticketId = "bc400000-0000-4000-8000-000000000003";
const otherCompanyId = "bc400000-0000-4000-8000-000000000004";
const profile = { id: userId, tenant_id: tenantId, is_active: true };
const company = { id: companyId, name: "Cliente Sintético", cnaes: [], is_vip: false };
const otherCompany = { id: otherCompanyId, name: "Outro Cliente Sintético", cnaes: [] };
const equipment = {
  id: equipmentId,
  company_id: companyId,
  companies: { name: company.name },
  name: "Servidor Sintético",
  status: "active",
};
const ticket = {
  id: ticketId,
  tenant_id: tenantId,
  company_id: companyId,
  companies: { id: companyId, name: company.name },
  number: 1,
  subject: "Ticket Sintético",
  status: "new",
  priority: "medium",
  channel: "manual",
  tipo_atendimento: "contratual",
  created_at: "2026-12-07T12:00:00Z",
};

let visibleModules = ["clientes", "equipamentos", "tickets", "cofre_senhas"];
const vaultReads = [];
const app = await startLocalApp((request, response) => {
  const url = new URL(request.url, "http://fixture");
  let data = profile;
  switch (url.pathname) {
    case "/rest/v1/rpc/get_effective_permissions":
      data = [
        ...visibleModules.map((module) => ({ module, action: "view", effective: true })),
        { module: "cofre_senhas", action: "create", effective: true },
        { module: "clientes", action: "delete", effective: true },
        { module: "equipamentos", action: "edit", effective: true },
        { module: "equipamentos", action: "delete", effective: true },
      ];
      break;
    case "/vault/entries":
      vaultReads.push(url.searchParams);
      data = { items: [], page: 1, pageSize: 10, total: 0 };
      break;
    case "/vault/options":
      data = { companies: [company, otherCompany], equipments: [equipment] };
      break;
  }
  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
});
const token = jwt.sign(
  {
    email: "operator@example.test",
    tenant_id: tenantId,
    session_version: 0,
    app: "apticket",
    role: "authenticated",
    aud: "authenticated",
  },
  "isolated-security-test-jwt-key",
  { subject: userId, expiresIn: "1h" },
);

let browser;
try {
  browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH ??
      (process.platform === "win32"
        ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
        : undefined),
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.setDefaultTimeout(10_000);
  await page.addInitScript((token) => localStorage.setItem("apticket_session_token", token), token);
  await page.route(/https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com)\//, (route) =>
    route.abort(),
  );
  await page.route("https://fixture-supabase.example.test/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split("/").at(-1);
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "content-type": "application/json",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (
      (table === "companies" && request.method() === "DELETE") ||
      (table === "equipments" && ["DELETE", "PATCH"].includes(request.method()))
    ) {
      const kind = table === "companies" ? "company" : "equipment";
      return route.fulfill({
        status: 409,
        headers,
        json: {
          code: "23503",
          message: `update or delete on table "${table}" violates foreign key constraint "vault_entries_${kind}_fk" on table "vault_entries"`,
        },
      });
    }
    const data =
      {
        companies: url.searchParams.has("id") ? company : [company, otherCompany],
        equipments: [equipment],
        tickets: url.searchParams.get("id")?.startsWith("eq.") ? ticket : [],
        profiles: url.searchParams.get("id")?.startsWith("eq.") ? profile : [profile],
      }[table] ?? [];
    return route.fulfill({ headers, json: data });
  });

  await page.goto(`${app.origin}/customers`);
  await page.getByRole("button", { name: `Visualizar cliente ${company.name}` }).click();
  const customer = page.getByRole("dialog", { name: "Visualizar cliente" });
  await customer.getByText(/modo de leitura/i).waitFor();
  const customerTab = customer.getByRole("tab", { name: "Cofre de Senhas" });
  await customerTab.waitFor();
  await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/backend/vault/entries",
    ),
    customerTab.press("Enter"),
  ]);
  const customerVault = customer.getByRole("tabpanel", { name: "Cofre de Senhas" });
  await customerVault.waitFor();
  assert.equal(await customerVault.evaluate((panel) => panel.closest("form") === null), true);
  assert.equal(await customer.getByText(/modo de leitura/i).isVisible(), false);
  assert.ok(vaultReads.some((read) => read.get("companyId") === companyId));
  await customerVault.getByRole("button", { name: "Nova credencial", exact: true }).click();
  const credential = page.getByRole("dialog", { name: "Nova credencial" });
  const title = credential.getByRole("textbox", { name: "Título" });
  await title.fill("Credencial sintética");
  assert.equal(await title.inputValue(), "Credencial sintética");
  await page.keyboard.press("Escape");
  await credential.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: `Remover cliente ${company.name}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remover" }).click();
  await page
    .getByRole("alertdialog")
    .getByText(/remova ou transfira.*Cofre de Senhas/i)
    .waitFor();

  await page.goto(`${app.origin}/equipments`);
  await page.getByRole("button", { name: `Editar equipamento ${equipment.name}` }).click();
  const asset = page.getByRole("dialog", { name: "Editar equipamento" });
  await asset.getByRole("combobox").first().click();
  await page.getByRole("option", { name: otherCompany.name }).click();
  await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/backend/vault/entries",
    ),
    asset.getByRole("tab", { name: "Cofre de Senhas" }).click(),
  ]);
  assert.equal(vaultReads.at(-1)?.get("companyId"), companyId);
  assert.equal(vaultReads.at(-1)?.get("equipmentId"), equipmentId);
  await asset.getByRole("tab", { name: "Dados" }).click();
  assert.match(await asset.getByRole("combobox").first().innerText(), /Outro Cliente Sintético/);
  await asset.getByRole("button", { name: "Salvar" }).click();
  await asset.getByText(/desvincule.*Cofre de Senhas/i).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: `Remover equipamento ${equipment.name}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remover" }).click();
  await page
    .getByRole("alertdialog")
    .getByText(/desvincule.*Cofre de Senhas/i)
    .waitFor();

  await page.goto(`${app.origin}/tickets/${ticketId}`);
  const shortcut = page.getByRole("link", { name: "Cofre do cliente" });
  await shortcut.waitFor().catch(async (cause) => {
    throw new Error(`${await page.locator("body").innerText()}\n${pageErrors.join("\n")}`, {
      cause,
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await shortcut.waitFor().catch(async (cause) => {
    throw new Error(
      `Atalho no mobile: ${await page.locator("body").innerText()}\n${pageErrors.join("\n")}`,
      { cause },
    );
  });
  const href = new URL(await shortcut.getAttribute("href"), app.origin);
  assert.equal(href.pathname, "/password-vault");
  assert.equal(href.searchParams.get("companyId"), companyId);
  assert.equal(href.searchParams.get("ticketId"), ticketId);
  await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/backend/vault/entries",
    ),
    shortcut.click(),
  ]);
  await page.getByRole("heading", { level: 1, name: "Cofre de Senhas" }).waitFor();
  assert.equal(vaultReads.at(-1)?.get("ticketId"), ticketId);

  visibleModules = ["clientes", "cofre_senhas"];
  await page.goto(href.href);
  await page.getByText("Sem acesso a este contexto", { exact: true }).waitFor();
  await page.goto(`${app.origin}/password-vault?companyId=inválido`);
  await page.getByText("Não foi possível abrir o cofre", { exact: true }).waitFor();
  visibleModules = ["cofre_senhas"];
  await page.goto(`${app.origin}/password-vault`);
  await page.getByText("Sem acesso", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Cofre de Senhas", exact: true }).count(), 0);
  console.log(
    "PASS vault permissions, persisted tab scopes, independent forms, ticket link, and FK conflicts",
  );
} finally {
  await browser?.close();
  await app.close();
}
