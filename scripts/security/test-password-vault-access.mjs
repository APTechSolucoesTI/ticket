import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = path.join(root, "apps/web");
const requireWeb = createRequire(path.join(web, "package.json"));
const requireTools = createRequire(
  path.join(root, "node_modules/.cache/atomic-flow-tools/package.json"),
);
const { chromium } = requireTools(process.env.APTICKET_PLAYWRIGHT_MODULE || "playwright");
const { createServer } = await import(pathToFileURL(requireWeb.resolve("vite")).href);
const { default: react } = await import(
  pathToFileURL(requireWeb.resolve("@vitejs/plugin-react")).href
);
const { default: tailwind } = await import(
  pathToFileURL(requireWeb.resolve("@tailwindcss/vite")).href
);
const directory = path.join(root, "node_modules/.cache/password-vault-access");
const fixture = path.join(root, "scripts/security/fixtures/password-vault-access.tsx");
const fsUrl = (file) => `/@fs/${file.replaceAll("\\", "/")}`;
await mkdir(directory, { recursive: true });
await writeFile(
  path.join(directory, "index.html"),
  `<!doctype html><html lang="pt-BR"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${fsUrl(path.join(web, "src/styles.css"))}"></head><body><div id="root"></div><script type="module" src="${fsUrl(fixture)}"></script></body></html>`,
);

const server = await createServer({
  configFile: false,
  envDir: false,
  root: directory,
  logLevel: "warn",
  plugins: [
    react(),
    tailwind(),
    {
      name: "fixture-permissions",
      resolveId(id) {
        if (id === "\0fixture-permissions") return id;
      },
      load(id) {
        if (id === "\0fixture-permissions")
          return `import { useSyncExternalStore } from "react";
            const listeners = new Set();
            let canViewTickets = true;
            window.revokeTicketPermission = () => { canViewTickets = false; listeners.forEach((notify) => notify()); };
            const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
            export function usePermissions() {
              const tickets = useSyncExternalStore(subscribe, () => canViewTickets);
              return { loading: false, has: (module) => module !== "tickets" || tickets };
            }`;
      },
    },
  ],
  resolve: {
    alias: [
      { find: "@/lib/use-permissions", replacement: "\0fixture-permissions" },
      { find: "@", replacement: path.join(web, "src") },
      ...["react", "react-dom", "@tanstack/react-query"].map((name) => ({
        find: name,
        replacement: path.dirname(requireWeb.resolve(`${name}/package.json`)),
      })),
    ],
  },
  optimizeDeps: { entries: [fixture] },
  server: { host: "127.0.0.1", port: 0, fs: { allow: [root] } },
});

let browser;
try {
  await server.listen();
  const windowsChrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const executablePath =
    process.env.CHROME_PATH ?? (existsSync(windowsChrome) ? windowsChrome : undefined);
  browser = await chromium.launch({ headless: true, executablePath });
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.vaultClipboard = [];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          if (window.rejectVaultClipboardOnce) {
            window.rejectVaultClipboardOnce = false;
            throw new DOMException("User activation required", "NotAllowedError");
          }
          window.vaultClipboard.push(value);
        },
      },
    });
  });
  const requests = [];
  const listQueries = [];
  const auditQueries = [];
  const optionQueries = [];
  const syntheticView = "v".repeat(43);
  let delayed;
  let rejectCreate = true;
  let rejectEquipmentSearch = true;
  let typedRecord;
  await page.route(/\/backend\/vault\/entries(?:[/?].*)?$/, async (route) => {
    const url = new URL(route.request().url());
    const action = url.pathname.split("/").at(-1);
    if (route.request().method() === "GET") {
      listQueries.push(Object.fromEntries(url.searchParams));
      const pageNo = Number(url.searchParams.get("page"));
      const title = pageNo === 1 ? "Primeira credencial" : "Segunda credencial";
      await route.fulfill({
        json: {
          items: [
            {
              id: `entry-${pageNo}`,
              company_id: "company-id",
              company_name: "Empresa de teste",
              equipment_id: "test-equipment",
              equipment_name: "Equipamento de teste",
              title,
              category: "server",
              subcategory: "IMAP",
              address: null,
              port: null,
              tags: [],
              expires_at: null,
              has_login: false,
              has_secret: true,
              has_notes: false,
              created_by: "user-id",
              updated_by: "user-id",
              created_at: "2026-12-07T00:00:00Z",
              updated_at: "2026-12-07T00:00:00Z",
              version: 7,
              ...(typedRecord && pageNo === 1 ? typedRecord : {}),
            },
          ],
          total: 11,
          page: pageNo,
          pageSize: 10,
        },
      });
      return;
    }
    const request = route.request();
    const upload = action === "with-attachments"
      ? await new Request(request.url(), {
          method: request.method(), headers: request.headers(), body: request.postDataBuffer(),
        }).formData()
      : undefined;
    requests.push({
      action,
      method: route.request().method(),
      body:
        route.request().method() === "DELETE"
          ? Object.fromEntries(url.searchParams)
          : upload ? JSON.parse(upload.get("payload")) : request.postDataJSON(),
    });
    if (delayed && action !== "close") await delayed;
    if (action === "open") {
      if (route.request().postDataJSON().currentPassword !== "synthetic-confirmation") {
        return route.fulfill({ status: 403, json: { message: "Senha atual inválida." } });
      }
      const id = url.pathname.split("/").at(-2);
      return route.fulfill({
        json: {
          viewToken: syntheticView,
          expiresIn: 300,
          entry: {
            id,
            company_id: "company-id",
            company_name: "Empresa de teste",
            equipment_id: id === "entry-1" ? "test-equipment" : null,
            equipment_name: id === "entry-1" ? "Equipamento de teste" : null,
            equipments:
              id === "entry-1"
                ? [
                    { id: "test-equipment", name: "Equipamento de teste" },
                    { id: "test-switch", name: "Switch de teste" },
                  ]
                : [],
            title: id === "entry-id" ? "Servidor de teste" : "Primeira credencial",
            category: "email",
            subcategory: "SMTP",
            address: null,
            port: null,
            endpoints: [
              { label: "Entrada", address: "imap.example.test", port: 993 },
              { label: "Saída", address: "smtp.example.test", port: 587 },
            ],
            tags: [],
            expires_at: null,
            has_login: true,
            has_secret: true,
            has_notes: false,
            created_by: "user-id",
            updated_by: "user-id",
            created_at: "2026-12-07T00:00:00Z",
            updated_at: "2026-12-07T00:00:00Z",
            version: 7,
            ...(id === typedRecord?.id ? typedRecord : {}),
          },
        },
      });
    }
    if (action === "entries" && rejectCreate) {
      rejectCreate = false;
      await route.fulfill({
        status: 503,
        json: { message: "Operação temporariamente indisponível." },
      });
      return;
    }
    if (upload) {
      const file = upload.get("files");
      assert.equal(file.name, "vpn.ovpn");
      assert.equal(await file.text(), "client\n");
    }
    if (["entries", "with-attachments"].includes(action) && requests.at(-1).body.credentialType === "wifi") {
      const { title, purpose, attributes, customFields, attachments } = requests.at(-1).body;
      typedRecord = {
        id: "typed-entry",
        title,
        purpose,
        attributes,
        category: "network",
        credential_type: "wifi",
        has_login: false,
        has_secret: false,
        has_notes: false,
        custom_fields: customFields.map(({ id, label, kind, expiresAt }) => ({
          id,
          label,
          kind,
          has_value: true,
          expires_at: expiresAt,
          rotated_at: "2026-12-07T00:00:00Z",
        })),
        effective_expires_at: customFields[0].expiresAt,
        attachments: attachments?.add.map((item) => ({ ...item, size_bytes: 7 })),
      };
    }
    if (action === "download")
      return route.fulfill({ contentType: "application/octet-stream", body: "client\n" });
    if (action === "copy" || action === "reveal")
      await route.fulfill({ json: { value: "Synthetic protected value" } });
    else await route.fulfill({ status: 204 });
  });
  await page.route(/\/backend\/vault\/options(?:\?|$)/, async (route) => {
    const parameters = new URL(route.request().url()).searchParams;
    const companyId = parameters.get("companyId");
    const search = parameters.get("search");
    optionQueries.push(Object.fromEntries(parameters));
    if (companyId === "company-id" && search === "Equipamento de teste" && rejectEquipmentSearch) {
      rejectEquipmentSearch = false;
      return route.fulfill({ status: 503, json: { message: "Consulta indisponível." } });
    }
    await route.fulfill({
      json: {
        companies:
          !companyId && search === "Outra empresa"
            ? [{ id: "another-company", name: "Outra empresa" }]
            : [{ id: "company-id", name: "Empresa de teste" }],
        equipments:
          companyId === "company-id" && search === "Equipamento de teste"
            ? [{ id: "test-equipment", name: "Equipamento de teste" }]
            : companyId === "company-id" && search === "Switch de teste"
              ? [{ id: "test-switch", name: "Switch de teste" }]
              : [],
      },
    });
  });
  await page.route(/\/backend\/vault\/audit(?:\?|$)/, (route) => {
    const url = new URL(route.request().url());
    auditQueries.push(Object.fromEntries(url.searchParams));
    return route.fulfill({
      json: {
        items: [
          {
            id: "audit-id",
            actor_id: "user-id",
            actor_name: "Pessoa de teste",
            entry_id: "entry-1",
            company_id: "company-id",
            destination_company_id: null,
            equipment_id: null,
            ticket_id: "ticket-id",
            action: "edit",
            attempted_action: null,
            changed_fields: ["title"],
            created_at: "2026-12-07T00:00:00Z",
          },
        ],
        total: 1,
        page: 1,
        pageSize: Number(url.searchParams.get("pageSize")),
      },
    });
  });
  await page.clock.install();
  await page.goto(server.resolvedUrls.local[0]);

  const button = (name) => page.getByRole("button", { name, exact: true });
  const combobox = (name) => page.getByRole("combobox", { name, exact: true });
  const selectDialog = (field) =>
    page.getByRole("dialog", {
      name: `Selecionar ${field.toLocaleLowerCase("pt-BR")}`,
      exact: true,
    });
  async function selectOption(field, option, search) {
    await combobox(field).click();
    const dropdown = selectDialog(field);
    if (search) {
      await dropdown.getByRole("combobox", { name: "Buscar opções", exact: true }).fill(search);
      await page.clock.runFor(400);
    }
    await dropdown.getByRole("option", { name: option, exact: true }).click();
    await dropdown.waitFor({ state: "hidden" });
  }
  const secret = page.getByText("Synthetic protected value", { exact: true });
  const password = page.getByLabel("Senha atual da sua conta", { exact: true });
  const dialog = page.getByRole("dialog", { name: "Servidor de teste" });
  const requestBody = {
    version: 7,
    ticketId: "ticket-id",
    currentPassword: "synthetic-confirmation",
  };
  const disclosureBody = {
    version: 7,
    ticketId: "ticket-id",
    field: "secret",
    viewToken: syntheticView,
  };
  const confirmation = page.getByRole("dialog", { name: "Confirmar acesso à credencial" });

  async function unlock() {
    await confirmation.waitFor();
    await password.fill(requestBody.currentPassword);
    await button("Confirmar").click();
  }
  const disclose = (action) => button(`${action} Senha / segredo`).click();

  await button("Abrir credencial").focus();
  await page.keyboard.press("Enter");
  await confirmation.waitFor();
  assert.equal(await dialog.count(), 0);
  assert.equal(await button("Revelar Senha / segredo").count(), 0);
  assert.equal(await secret.count(), 0);
  assert.equal(requests.length, 0);
  await password.fill("senha incorreta");
  await button("Confirmar").click();
  await page.getByRole("alert").filter({ hasText: "Confira a senha atual" }).waitFor();
  assert.equal(await dialog.count(), 0);
  await unlock();
  await dialog.waitFor();
  await dialog.getByText("smtp.example.test", { exact: true }).waitFor();
  await dialog.getByText("SMTP", { exact: true }).waitFor();
  assert.equal(await secret.count(), 0);
  assert.deepEqual(requests.at(-1), { action: "open", method: "POST", body: requestBody });
  await disclose("Revelar");
  await secret.waitFor();
  assert.deepEqual(requests.at(-1), { action: "reveal", method: "POST", body: disclosureBody });
  assert.equal(await page.evaluate(() => window.vaultClipboard.length), 0);
  await page.clock.fastForward(30_100);
  await secret.waitFor({ state: "detached" });

  await disclose("Copiar");
  await page.waitForFunction(() => window.vaultClipboard.length === 1);
  assert.equal(await password.count(), 0);
  assert.deepEqual(requests.at(-1), { action: "copy", method: "POST", body: disclosureBody });
  assert.deepEqual(await page.evaluate(() => window.vaultClipboard), ["Synthetic protected value"]);
  assert.equal(await secret.count(), 0);

  await page.evaluate(() => {
    window.rejectVaultClipboardOnce = true;
  });
  await disclose("Copiar");
  const fallback = button("Copiar agora");
  await fallback.waitFor({ timeout: 1800 });
  const beforeFallback = requests.length;
  assert.equal(await secret.count(), 0);
  await fallback.click();
  await fallback.waitFor({ state: "detached" });
  assert.equal(requests.length, beforeFallback);
  assert.equal(await page.evaluate(() => window.vaultClipboard.length), 2);

  await page.evaluate(() => {
    window.rejectVaultClipboardOnce = true;
  });
  await disclose("Copiar");
  await fallback.waitFor();
  await page.clock.fastForward(30_100);
  await fallback.waitFor({ state: "detached" });

  await disclose("Revelar");
  await secret.waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await secret.waitFor({ state: "detached" });
  assert.equal(await password.count(), 0);

  let release;
  delayed = new Promise((resolve) => {
    release = resolve;
  });
  await disclose("Copiar");
  await button("Fechar").click();
  await dialog.waitFor({ state: "detached" });
  await page.clock.fastForward(25);
  assert.equal(
    await button("Abrir credencial").evaluate((element) => document.activeElement === element),
    true,
  );
  const closedResponse = page.waitForResponse((response) => response.url().endsWith("/copy"));
  release();
  await (await closedResponse).finished();
  await page.clock.runFor(25);
  assert.equal(await page.evaluate(() => window.vaultClipboard.length), 2);
  assert.equal(await secret.count(), 0);
  assert.ok(
    requests.some(
      (request) => request.action === "close" && request.body.viewToken === syntheticView,
    ),
  );

  await button("Abrir credencial").click();
  await unlock();
  await dialog.waitFor();
  await page.clock.fastForward(300_050);
  await confirmation.getByText(/o acesso expirou/i).waitFor();
  assert.equal(await dialog.count(), 0);
  assert.equal(await secret.count(), 0);
  await confirmation.getByRole("button", { name: "Cancelar" }).click();

  await button("Abrir credencial").click();
  await unlock();
  await dialog.waitFor();
  delayed = new Promise((resolve) => {
    release = resolve;
  });
  await disclose("Revelar");
  await page.evaluate(() => window.clearVaultSession());
  await dialog.waitFor({ state: "detached" });
  const invalidSessionResponse = page.waitForResponse((response) =>
    response.url().endsWith("/reveal"),
  );
  release();
  await (await invalidSessionResponse).finished();
  await page.clock.runFor(25);
  assert.equal(await secret.count(), 0);

  await page.reload();
  await button("Editar teste").click();
  const edit = page.getByRole("dialog", { name: "Editar credencial" });
  await edit.getByRole("button", { name: "Maximizar janela" }).waitFor();
  const protectedField = page.getByLabel("Senha / segredo", { exact: true });
  assert.equal(
    await page.getByRole("textbox", { name: "Endereço", exact: true }).inputValue(),
    "legacy.example.test",
  );
  assert.equal(await protectedField.inputValue(), "");
  assert.equal(await password.count(), 0);
  await page.getByLabel("Título", { exact: true }).fill("Título atualizado");
  delayed = new Promise((resolve) => {
    release = resolve;
  });
  await button("Salvar credencial").click();
  await button("Salvando…").waitFor();
  try {
    assert.equal(await button("Cancelar").isDisabled(), true);
    await edit.getByRole("button", { name: "Minimizar janela" }).click();
    assert.equal(await edit.isVisible(), true);
    await page.keyboard.press("Escape");
    assert.equal(await edit.isVisible(), true);
  } finally {
    release();
  }
  await edit.waitFor({ state: "detached" });
  assert.deepEqual(requests.at(-1), {
    action: "entry-id",
    method: "PATCH",
    body: { title: "Título atualizado", ticketId: "ticket-id", version: 7 },
  });

  await button("Abrir listagem").click();
  const title = page.getByRole("heading", { name: "Cofre de Senhas", level: 1 });
  await title.waitFor();
  for (const [width, dark] of [
    [390, false],
    [768, true],
    [1440, false],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark);
    await page.getByRole("table").getByText("Primeira credencial", { exact: true }).waitFor();
    await button("Colunas").waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    const create = await button("Nova credencial").boundingBox();
    assert.ok(create && create.x >= 0 && create.x + create.width <= width);
    if (width < 640) {
      assert.ok(create.height >= 44);
      const search = await page
        .getByRole("textbox", { name: /Buscar credenciais por título/ })
        .boundingBox();
      assert.ok(search && search.width >= 224, "mobile search leaves room for the placeholder");
      await button("Mais ações para Primeira credencial").click();
      await page.getByRole("menuitem", { name: "Visualizar", exact: true }).waitFor();
      await page.keyboard.press("Escape");
    }
  }
  const newCredential = button("Nova credencial");
  await newCredential.click();
  const panelForm = page.getByRole("dialog", { name: "Nova credencial" });
  await panelForm.getByRole("button", { name: "Fechar janela" }).click();
  await panelForm.waitFor({ state: "detached" });
  await newCredential.and(page.locator(":focus")).waitFor();
  await button("Próxima página").click();
  await page.getByRole("table").getByText("Segunda credencial", { exact: true }).waitFor();
  assert.deepEqual(listQueries.at(-1), {
    companyId: "company-id",
    ticketId: "ticket-id",
    page: "2",
    pageSize: "10",
  });
  await page
    .getByRole("textbox", { name: /Buscar credenciais por título/ })
    .fill("smtp.example.test");
  await page.clock.runFor(400);
  await page.getByRole("table").getByText("Primeira credencial", { exact: true }).waitFor();
  assert.deepEqual(listQueries.at(-1), {
    companyId: "company-id",
    ticketId: "ticket-id",
    search: "smtp.example.test",
    page: "1",
    pageSize: "10",
  });
  await button("Filtros").click();
  await page.getByLabel("Subcategoria", { exact: true }).fill("IMAP");
  await page.clock.runFor(400);
  await page.waitForFunction(() => !document.body.innerText.includes("Atualizando credenciais…"));
  assert.equal(listQueries.at(-1).subcategory, "IMAP");
  await page.keyboard.press("Escape");
  await button("Editar Primeira credencial").click();
  await confirmation.waitFor();
  assert.equal(await edit.count(), 0);
  await unlock();
  await edit.waitFor();
  const subcategory = edit.getByLabel("Subcategoria", { exact: true });
  assert.equal(await subcategory.inputValue(), "SMTP");
  await selectOption("Categoria", "Rede");
  assert.equal(await subcategory.inputValue(), "");
  await selectOption("Categoria", "E-mail");
  assert.equal(await subcategory.inputValue(), "SMTP");
  const switchStar = button("Definir Switch de teste como equipamento principal");
  await switchStar.click();
  assert.equal(await switchStar.getAttribute("aria-pressed"), "true");
  await edit.getByRole("button", { name: "Salvar credencial", exact: true }).click();
  await edit.waitFor({ state: "detached" });
  assert.deepEqual(requests.filter(({ method }) => method === "PATCH").at(-1).body, {
    version: 7,
    ticketId: "ticket-id",
    equipmentId: "test-switch",
    equipmentIds: ["test-switch", "test-equipment"],
  });
  await button("Auditoria").click();
  await page
    .getByRole("table", { name: "Eventos de auditoria" })
    .getByText("Pessoa de teste", { exact: true })
    .waitFor();
  assert.deepEqual(auditQueries.at(-1), { companyId: "company-id", page: "1", pageSize: "10" });
  await button("Colunas").click();
  const settings = page.getByRole("dialog", { name: "Configurar listagem" });
  await settings.getByRole("combobox").click();
  await page.getByRole("option", { name: "20 registros", exact: true }).click();
  await settings.getByRole("button", { name: "Aplicar", exact: true }).click();
  const audit = page.getByRole("region", { name: "Auditoria do cofre" });
  await audit.getByRole("button", { name: "Colunas", exact: true }).waitFor({ state: "visible" });
  await audit.getByRole("button", { name: "Colunas", exact: true }).click();
  assert.equal(await settings.getByRole("combobox").innerText(), "20 registros");
  await settings.getByRole("button", { name: "Cancelar", exact: true }).click();
  assert.deepEqual(auditQueries.at(-1), { companyId: "company-id", page: "1", pageSize: "20" });
  await audit.getByRole("button", { name: "Filtros", exact: true }).click();
  const filterId = "123e4567-e89b-42d3-a456-426614174000";
  await page.getByRole("textbox", { name: "ID da credencial" }).fill(filterId);
  const filteredAudit = page.waitForResponse((response) =>
    response.url().includes(`entryId=${filterId}`),
  );
  await page.getByRole("button", { name: "Aplicar filtros" }).click();
  await filteredAudit;
  assert.deepEqual(auditQueries.at(-1), {
    companyId: "company-id",
    entryId: filterId,
    page: "1",
    pageSize: "20",
  });

  await button("Credenciais").click();
  await button("Colunas").click();
  assert.equal(await settings.getByRole("combobox").innerText(), "10 registros");
  await settings.getByRole("button", { name: "Cancelar", exact: true }).click();
  async function chooseRowAction(name) {
    await button("Mais ações para Primeira credencial").click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  await chooseRowAction("Transferir para outro cliente");
  await selectOption("Cliente de destino", "Outra empresa", "Outra empresa");
  assert.equal(
    await page.getByLabel("Equipamentos", { exact: true }).innerText(),
    "Adicionar equipamentos",
  );
  await password.fill(requestBody.currentPassword);
  delayed = new Promise((resolve) => {
    release = resolve;
  });
  await button("Transferir credencial").click();
  const transfer = page.getByRole("dialog", { name: "Transferir credencial" });
  await button("Transferindo…").waitFor();
  try {
    assert.equal(await button("Cancelar").isDisabled(), true);
    await page.keyboard.press("Escape");
    assert.equal(await transfer.isVisible(), true);
  } finally {
    release();
  }
  await transfer.waitFor({ state: "detached" });
  assert.deepEqual(requests.at(-1), {
    action: "transfer",
    method: "POST",
    body: {
      companyId: "another-company",
      equipmentId: null,
      currentPassword: requestBody.currentPassword,
      ticketId: "ticket-id",
      version: 7,
    },
  });

  await chooseRowAction("Desvincular equipamento");
  await button("Desvincular equipamento").click();
  await page
    .getByRole("alertdialog", { name: "Desvincular equipamento" })
    .waitFor({ state: "detached" });
  assert.deepEqual(requests.at(-1), {
    action: "detach",
    method: "POST",
    body: { ticketId: "ticket-id", version: 7 },
  });

  await chooseRowAction("Excluir");
  const deletion = page.getByRole("alertdialog", { name: "Excluir credencial" });
  await deletion.waitFor();
  assert.equal(
    await deletion
      .getByRole("button", { name: "Cancelar" })
      .evaluate((element) => document.activeElement === element),
    true,
  );
  await button("Excluir credencial").click();
  await deletion.waitFor({ state: "detached" });
  assert.deepEqual(requests.at(-1), {
    action: "entry-1",
    method: "DELETE",
    body: { ticketId: "ticket-id", version: "7" },
  });

  await button("Editar teste").click();
  await page.getByLabel("Remover senha / segredo atual", { exact: true }).check();
  await password.fill(requestBody.currentPassword);
  const beforeInvalid = requests.length;
  await button("Salvar credencial").click();
  await page
    .getByRole("alert")
    .getByText(/mantenha pelo menos uma senha/i)
    .waitFor();
  assert.equal(requests.length, beforeInvalid);
  const notes = page.getByLabel("Notas", { exact: true });
  await notes.focus();
  await notes.fill("Nota sintética em substituição");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await notes.inputValue(), "••••••••");
  await page.getByLabel("Título", { exact: true }).focus();
  assert.equal(await notes.inputValue(), "••••••••");
  const revealNotes = button("Mostrar Notas");
  await revealNotes.press("Enter");
  assert.equal(await notes.inputValue(), "Nota sintética em substituição");
  await page.getByLabel("Título", { exact: true }).focus();
  assert.equal(await notes.inputValue(), "••••••••");
  await button("Salvar credencial").click();
  await edit.waitFor({ state: "detached" });
  assert.deepEqual(requests.at(-1).body, {
    secret: null,
    notes: "Nota sintética em substituição",
    currentPassword: requestBody.currentPassword,
    ticketId: "ticket-id",
    version: 7,
  });

  await button("Cadastrar teste").click();
  const equipmentControl = page.getByLabel("Equipamentos", { exact: true });
  const equipmentEditor = page.getByRole("dialog", { name: "Equipamentos", exact: true });
  const equipment = combobox("Equipamento 1 · Principal");
  const equipmentOptions = selectDialog("Equipamento 1 · Principal");
  const equipmentSearch = equipmentOptions.getByRole("combobox", { name: "Buscar opções" });
  assert.equal(await equipmentControl.isDisabled(), true);
  await selectOption("Cliente", "Empresa de teste");
  await equipmentControl.click();
  await equipment.click();
  await equipmentSearch.fill("Sem correspondência");
  await page.clock.runFor(400);
  await equipmentOptions.getByText("Nenhuma opção encontrada.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await equipmentOptions.waitFor({ state: "hidden" });
  assert.equal(await equipment.innerText(), "Selecione o equipamento");
  await equipment.click();
  await equipmentSearch.fill("Equipamento de teste");
  await page.clock.runFor(400);
  await equipmentOptions.getByRole("button", { name: "Tentar novamente" }).press("Enter");
  await equipmentOptions.getByRole("option", { name: "Equipamento de teste", exact: true }).click();
  await equipmentOptions.waitFor({ state: "hidden" });
  assert.deepEqual(optionQueries.at(-1), {
    companyId: "company-id",
    search: "Equipamento de teste",
  });
  assert.equal(await equipment.innerText(), "Equipamento de teste");
  await equipmentEditor.getByRole("button", { name: "Adicionar equipamento", exact: true }).click();
  await selectOption("Equipamento 2", "Switch de teste", "Switch de teste");
  await equipmentEditor.getByRole("button", { name: "Concluir", exact: true }).click();
  await equipmentEditor.waitFor({ state: "hidden" });
  assert.equal(await equipmentControl.innerText(), "2 equipamentos cadastrados");
  await switchStar.click();
  assert.equal(await switchStar.getAttribute("aria-pressed"), "true");
  await button("Remover equipamento Equipamento de teste").click();
  assert.equal(await equipmentControl.innerText(), "1 equipamento cadastrado");
  assert.equal(await switchStar.getAttribute("aria-pressed"), "true");
  await selectOption("Cliente", "Outra empresa", "Outra empresa");
  assert.deepEqual(optionQueries.at(-1), { search: "Outra empresa" });
  assert.equal(await equipmentControl.innerText(), "Adicionar equipamentos");
  assert.equal(await button("Remover equipamento Equipamento de teste").count(), 0);
  await combobox("Categoria").press("ArrowDown");
  const categoryOptions = selectDialog("Categoria");
  await categoryOptions.getByRole("combobox", { name: "Buscar opções" }).fill("Servidor");
  await categoryOptions.getByRole("option", { name: "Servidor", exact: true }).waitFor();
  await categoryOptions.getByRole("button", { name: "Concluir" }).click();
  await categoryOptions.waitFor({ state: "hidden" });
  assert.equal(await combobox("Categoria").innerText(), "Servidor");
  await page.getByLabel("Subcategoria", { exact: true }).fill("Infraestrutura");
  const address = page.getByRole("textbox", { name: "Endereço", exact: true });
  const port = page.getByRole("textbox", { name: "Porta", exact: true });
  const label = page.getByRole("textbox", { name: "Rótulo (opcional)", exact: true });
  assert.equal(await label.first().inputValue(), "");
  assert.equal(await label.first().evaluate((input) => input.readOnly), true);
  await address.first().fill("ssh.example.test");
  await port.first().fill("22");
  await label.first().focus();
  await label.first().fill("SSH");
  await button("Adicionar endereço").click();
  await address.last().fill("panel.example.test");
  await port.last().fill("443");
  assert.equal(await label.last().inputValue(), "");
  await label.last().focus();
  await label.last().fill("Painel");
  await button("Adicionar endereço").click();
  await address.last().fill("remove.example.test");
  await button("Remover endereço 3").click();
  await page.getByLabel("Título", { exact: true }).fill("Nova credencial de teste");
  await protectedField.fill("rascunho sintético");
  assert.equal(await protectedField.getAttribute("type"), "text");
  await page.getByLabel("Título", { exact: true }).focus();
  assert.equal(await protectedField.getAttribute("type"), "password");
  await button("Mostrar Senha / segredo").click();
  assert.equal(await protectedField.getAttribute("type"), "text");
  await button("Ocultar Senha / segredo").click();
  assert.equal(await protectedField.getAttribute("type"), "password");
  await button("Gerador de senhas").click();
  await button("Preencher senha gerada").click();
  const generated = await protectedField.inputValue();
  assert.equal(generated.length, 24);
  const create = page.getByRole("dialog", { name: "Nova credencial" });
  await password.fill(requestBody.currentPassword);
  await create.getByRole("button", { name: "Minimizar janela" }).click();
  await create.waitFor({ state: "hidden" });
  await button("Restaurar Nova credencial").click();
  assert.equal(await password.inputValue(), "");
  assert.equal(await protectedField.inputValue(), generated);
  assert.equal(
    await page.getByLabel("Título", { exact: true }).inputValue(),
    "Nova credencial de teste",
  );
  await password.fill(requestBody.currentPassword);
  await button("Salvar credencial").click();
  await page
    .getByRole("alert")
    .getByText("Não foi possível salvar a credencial.", { exact: true })
    .waitFor();
  const { requestId } = requests.at(-1).body;
  assert.match(requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(await password.inputValue(), "");
  await password.fill(requestBody.currentPassword);
  await button("Salvar credencial").click();
  await page.getByRole("dialog", { name: "Nova credencial" }).waitFor({ state: "detached" });
  assert.deepEqual(requests.at(-1), {
    action: "entries",
    method: "POST",
    body: {
      companyId: "another-company",
      requestId,
      equipmentId: null,
      title: "Nova credencial de teste",
      category: "server",
      subcategory: "Infraestrutura",
      endpoints: [
        { label: "SSH", address: "ssh.example.test", port: 22 },
        { label: "Painel", address: "panel.example.test", port: 443 },
      ],
      tags: [],
      expiresAt: null,
      secret: generated,
      currentPassword: requestBody.currentPassword,
    },
  });

  await button("Abrir listagem central").click();
  await button("Auditoria").click();
  const auditTable = page.getByRole("table", { name: "Eventos de auditoria" });
  await auditTable.getByText("ticket-id", { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 900 });
  const mobileAudit = page.getByRole("region", { name: "Auditoria do cofre" });
  const auditBounds = await mobileAudit.boundingBox();
  const filterBounds = await mobileAudit.getByRole("button", { name: "Filtros" }).boundingBox();
  const columnBounds = await mobileAudit.getByRole("button", { name: "Colunas" }).boundingBox();
  assert.ok(auditBounds && auditBounds.x + auditBounds.width <= 390);
  assert.ok(filterBounds && columnBounds);
  assert.ok(
    filterBounds.y + filterBounds.height <= columnBounds.y ||
      filterBounds.x + filterBounds.width <= columnBounds.x,
    "mobile audit filters and columns do not overlap",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.revokeTicketPermission());
  await auditTable.getByText("ticket-id", { exact: true }).waitFor({ state: "detached" });
  await button("Auditoria").click();
  await auditTable.getByText("Pessoa de teste", { exact: true }).waitFor();
  assert.equal(await auditTable.getByText("ticket-id", { exact: true }).count(), 0);

  await button("Credenciais").click();
  await button("Nova credencial").click();
  await selectOption("Cliente", "Empresa de teste");
  await combobox("Tipo de credencial").click();
  const typeOptions = selectDialog("Tipo de credencial");
  const expectedTypes = [
    "Acessos",
    "Administração de Acess Point",
    "Administração de Impressoras",
    "Administração de Mesh / Wifi",
    "Administração de Modens ou Roteadores",
    "Administração de Rede",
    "Administração de Switch Gerenciados",
    "Conexão PPPOe",
    "Monitoramento de Rede",
    "Tipo Personalizado",
    "VPN por Usuário",
  ];
  await typeOptions.getByRole("option", { name: expectedTypes[0], exact: true }).waitFor();
  assert.deepEqual(
    (await typeOptions.getByRole("option").allTextContents()).map((text) => text.trim()),
    expectedTypes,
  );
  await typeOptions
    .getByRole("option", { name: "Administração de Mesh / Wifi", exact: true })
    .click();
  await typeOptions.waitFor({ state: "hidden" });
  await page.getByLabel("Título", { exact: true }).fill("Rede Wi-Fi sintética");
  await page.getByLabel("SSID", { exact: true }).fill("Visita-5G");
  await page.getByLabel("Finalidade", { exact: true }).fill("Visitantes");
  const wifiField = page.getByRole("group", { name: "Senha Wi-Fi", exact: true });
  const wifiPassword = wifiField.getByLabel("Senha Wi-Fi", { exact: true });
  await wifiPassword.fill("senha sintética do modelo");
  assert.equal(await wifiPassword.getAttribute("type"), "text");
  await page.getByLabel("Expiração do campo", { exact: true }).first().fill("2030-02-01");
  assert.equal(await wifiPassword.getAttribute("type"), "password");
  await page.setViewportSize({ width: 390, height: 900 });
  const typedModal = page.getByRole("dialog", { name: "Nova credencial" });
  const typedBounds = await typedModal.boundingBox();
  assert.ok(typedBounds && typedBounds.x >= 0 && typedBounds.x + typedBounds.width <= 390);
  await page.setViewportSize({ width: 1440, height: 900 });
  await typedModal.getByLabel("Selecionar arquivos para anexar").setInputFiles({
    name: "vpn.ovpn", mimeType: "application/octet-stream", buffer: Buffer.from("client\n"),
  });
  await page.getByLabel("Descrição do anexo 1").fill("Perfil VPN de teste");
  await password.fill(requestBody.currentPassword);
  await button("Salvar credencial").click();
  await typedModal.waitFor({ state: "detached" });
  const typedCreate = requests.at(-1).body;
  assert.deepEqual(typedCreate.attachments.add.map(({ filename, description }) => ({ filename, description })),
    [{ filename: "vpn.ovpn", description: "Perfil VPN de teste" }]);
  assert.deepEqual(typedCreate.attributes, { ssid: "Visita-5G" });
  assert.equal(typedCreate.purpose, "Visitantes");
  assert.deepEqual(
    typedCreate.customFields.map(({ label, value, expiresAt }) => ({ label, value, expiresAt })),
    [{ label: "Senha Wi-Fi", value: "senha sintética do modelo", expiresAt: "2030-02-01" }],
  );
  await button("Visualizar Rede Wi-Fi sintética").click();
  await unlock();
  const typedDetails = page.getByRole("dialog", { name: "Rede Wi-Fi sintética" });
  await typedDetails.getByText("Visita-5G", { exact: true }).waitFor();
  assert.equal(await secret.count(), 0);
  const openCount = requests.filter(({ action }) => action === "open").length;
  await typedDetails.getByText("Perfil VPN de teste", { exact: true }).waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), button("Baixar vpn.ovpn").click()]);
  assert.equal(download.suggestedFilename(), "vpn.ovpn");
  assert.equal(requests.at(-1).body.viewToken, syntheticView);
  assert.equal(requests.filter(({ action }) => action === "open").length, openCount);
  await button("Revelar Senha Wi-Fi").click();
  await secret.waitFor();
  assert.equal(requests.at(-1).body.field, `custom:${typedCreate.customFields[0].id}`);
  assert.equal(requests.filter(({ action }) => action === "open").length, openCount);
  await button("Ocultar Senha Wi-Fi").click();
  await secret.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await typedDetails.waitFor({ state: "detached" });
  await button("Editar Rede Wi-Fi sintética").click();
  await unlock();
  const typedEdit = page.getByRole("dialog", { name: "Editar credencial" });
  await typedEdit.waitFor();
  assert.equal(await wifiPassword.inputValue(), "");
  assert.equal(await password.count(), 0);
  await wifiField.getByLabel("Expiração do campo", { exact: true }).fill("2031-03-01");
  assert.equal(await password.count(), 0);
  await button("Salvar credencial").click();
  await typedEdit.waitFor({ state: "detached" });
  const typedEditBody = requests.filter(({ method }) => method === "PATCH").at(-1).body;
  assert.deepEqual(typedEditBody.customFields, [
    {
      id: typedCreate.customFields[0].id,
      label: "Senha Wi-Fi",
      kind: "password",
      expiresAt: "2031-03-01",
    },
  ]);
  assert.equal(typedEditBody.currentPassword, undefined);
  assert.equal(typedEditBody.attachments, undefined);
  await button("Filtros").click();
  await selectOption("Tipo de credencial", "Administração de Mesh / Wifi");
  const filteredList = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get("purpose") === "Visitantes",
  );
  await page.getByLabel("Finalidade", { exact: true }).fill("Visitantes");
  await page.clock.runFor(450);
  const filteredRequest = await filteredList;
  assert.equal(new URL(filteredRequest.url()).searchParams.get("credentialType"), "wifi");

  assert.deepEqual(errors, []);
  console.log(
    "PASS protected fields stay masked until confirmation, expire, and clear on blur, dismissal and session change",
  );
  console.log(
    "PASS clipboard fallback reuses the same disclosure without revealing it and expires after 30 seconds",
  );
  console.log(
    "PASS metadata edits preserve protected values, explicit removal is validated, and create resets equipment when switching companies",
  );
  console.log(
    "PASS desktop, tablet and mobile layouts stay within the viewport and retain ticket scope during pagination, search and audit",
  );
  console.log(
    "PASS transfer, detach and delete preserve ticket scope and pending writes prevent user dismissal",
  );
  console.log(
    "PASS Wi-Fi presets save and edit labeled fields, filter by purpose, and reveal by field after one confirmation",
  );
  console.log("PASS attachments carry individual descriptions and download after one confirmation");
} finally {
  await browser?.close();
  await server.close();
}
