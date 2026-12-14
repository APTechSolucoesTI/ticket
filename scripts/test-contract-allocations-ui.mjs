// Real UI with isolated API fixtures. SQL tests exercise the real database.
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const directory = "apps/web/.output/server/_ssr";
const source = readFileSync(`${directory}/${readdirSync(directory).find((file) => file.startsWith("permissions.functions-"))}`, "utf8");
const permissionsId = source.match(/id:\s*"([^"]+)",\s*name:\s*"getMyPermissions"/)[1];
const operator = "ca300000-0000-4000-8000-000000000001";
const customer = "ca600000-0000-4000-8000-000000000001";
const supplier = "ca800000-0000-4000-8000-000000000001";
const categories = [1, 2].map((i) => ({ id: `ca400000-0000-4000-8000-00000000000${i}`, code: `10.01.000${i}`, name: i === 1 ? "Serviços" : "Licenças", direction: "both" }));
const centers = [1, 2].map((i) => ({ id: `ca500000-0000-4000-8000-00000000000${i}`, code: `20.01.000${i}`, name: i === 1 ? "Operações" : "Administração" }));
mkdirSync("artifacts/contract-allocations", { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const colorScheme = process.env.CONTRACT_TEST_THEME === "dark" ? "dark" : "light";
let active;
try {
  for (const width of [1440, 768, 390]) for (const kind of ["customer", "supplier"]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme }); active = page;
    const errors = []; let saved = null; let rows = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      const claims = btoa(JSON.stringify({ sub: "ca200000-0000-4000-8000-000000000001", email: "teste@example.test", name: "Teste", tenant_id: "ca100000-0000-4000-8000-000000000001", app: "apticket", exp: 4102444800 }));
      localStorage.setItem("apticket_session_token", `test.${claims}.mock`);
    });
    await page.route("**/*", async (route) => {
      const request = route.request(), url = request.url();
      if (url.includes("/_serverFn/")) return route.fulfill({ json: { result: url.includes(permissionsId) ? ["contratos", "contratos_fornecedores", "financeiro", "financeiro_contas_pagar"].flatMap((module) => ["view", "create", "edit", "delete"].map((action) => ({ module, action }))) : [], context: {} } });
      if (url.includes("/rest/v1/profiles")) return route.fulfill({ json: { tenant_id: "ca100000-0000-4000-8000-000000000001" } });
      if (url.includes("/rest/v1/rpc/get_supplier_contract_options")) return route.fulfill({ json: { companies: [{ id: operator, legal_name: "APTech", trade_name: "APTech", nfse_simples_nacional: "3", nfse_approximate_tax_percentage: 10.4 }], suppliers: [{ id: supplier, legal_name: "Fornecedor teste", trade_name: null, is_active: true }], categories, cost_centers: centers } });
      if (url.includes("/rest/v1/operating_companies")) return route.fulfill({ json: [{ id: operator, legal_name: "APTech", trade_name: "APTech", nfse_simples_nacional: "3", nfse_approximate_tax_percentage: 10.4 }] });
      if (url.includes("/rest/v1/companies")) return route.fulfill({ json: [{ id: customer, name: "Cliente teste" }] });
      if (url.includes("/rest/v1/suppliers")) return route.fulfill({ json: [{ id: supplier, legal_name: "Fornecedor teste", is_active: true }] });
      if (url.includes("/rest/v1/financial_categories")) return route.fulfill({ json: categories });
      if (url.includes("/rest/v1/financial_cost_centers")) return route.fulfill({ json: centers });
      if (/\/rest\/v1\/(contracts|supplier_contracts)(\?|$)/.test(url)) {
        if (["POST", "PATCH"].includes(request.method())) {
          saved = request.postDataJSON();
          const enrich = (items, options) => items.map((item) => ({ ...item, ...options.find((option) => option.id === item.item_id) }));
          rows = [{ ...saved, id: "ca700000-0000-4000-8000-000000000001", numero_contrato: "CONT-001", category_allocations: enrich(saved.category_allocations, categories), cost_center_allocations: enrich(saved.cost_center_allocations, centers), companies: { name: "Cliente teste" }, operating_companies: { legal_name: "APTech" }, contract_types: null, sla_policies: null }];
          if (kind === "supplier") return route.fulfill({ json: null });
          const row = { id: rows[0].id };
          return route.fulfill({ json: request.method() === "POST" ? row : [row] });
        }
        return route.fulfill({ json: rows });
      }
      if (!url.startsWith("http://127.0.0.1:4173")) return route.fulfill({ json: [] });
      return route.continue();
    });
    await page.goto(`http://127.0.0.1:4173/${kind === "customer" ? "contracts" : "supplier-contracts"}`);
    await page.getByRole("button", { name: "Novo contrato", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^(Novo|Editar) contrato/ });
    const save = dialog.getByRole("button", { name: "Salvar", exact: true });
    assert.equal(await save.isDisabled(), true);
    const categoryGroup = dialog.locator("fieldset").filter({ has: page.locator("legend", { hasText: "Categorias financeiras" }) });
    const centerGroup = dialog.locator("fieldset").filter({ has: page.locator("legend", { hasText: "Centros de custo" }) });
    async function choose(trigger, name) { await trigger.click(); await page.getByRole("option", { name, exact: true }).click(); }
    await choose(dialog.getByText("Empresa operadora *", { exact: true }).locator("..").getByRole("combobox"), "APTech");
    for (const [group, type, options, percentage] of [[categoryGroup, "categoria", categories, "70"], [centerGroup, "centro de custo", centers, "60"]]) {
      await group.getByRole("button", { name: `Adicionar ${type}`, exact: true }).click();
      assert.equal(await group.locator("input").first().inputValue(), "100");
      await choose(group.getByRole("combobox").first(), `${options[0].code} · ${options[0].name}`);
      await group.locator("input").first().fill(percentage);
      await group.getByRole("button", { name: `Adicionar ${type}`, exact: true }).click();
      assert.equal(await group.locator("input").nth(1).inputValue(), String(100 - Number(percentage)));
      await group.getByRole("combobox").nth(1).click();
      assert.equal(await page.getByRole("option", { name: `${options[0].code} · ${options[0].name}`, exact: true }).getAttribute("aria-disabled"), "true");
      await page.getByRole("option", { name: `${options[1].code} · ${options[1].name}`, exact: true }).click();
    }
    await save.waitFor({ state: "visible" });
    await categoryGroup.locator("input").first().fill("69");
    await categoryGroup.getByText("Total: 99% · faltam 1%", { exact: true }).waitFor();
    assert.equal(await save.isDisabled(), true);
    await categoryGroup.locator("input").first().fill("70.001");
    assert.equal(await save.isDisabled(), true);
    await categoryGroup.locator("input").first().fill("70");
    await centerGroup.locator("input").first().fill("0");
    assert.equal(await save.isDisabled(), true);
    await centerGroup.locator("input").first().fill("60");
    await choose(dialog.getByText(kind === "customer" ? "Cliente *" : "Fornecedor *", { exact: true }).locator("..").getByRole("combobox"), kind === "customer" ? "Cliente teste" : "Fornecedor teste");
    const fiscalTab = dialog.getByRole("tab", { name: "Configuração NFS-e" });
    const cadastroTab = dialog.getByRole("tab", { name: "Cadastro" });
    const fiscal = dialog.getByRole("tabpanel", { name: "Configuração NFS-e" });
    const billing = dialog.getByText("Tipo de faturamento *", { exact: true }).locator("..").getByRole("combobox");
    const national = fiscal.getByLabel("Código de tributação nacional");
    const incidence = fiscal.getByLabel("Município de incidência do ISS (código IBGE)");
    const municipal = fiscal.getByRole("combobox", { name: "Código de tributação municipal" });
    if (kind === "customer") {
      assert.equal(await fiscalTab.count(), 0);
      await choose(billing, "Emitir nota fiscal de serviço");
      await fiscalTab.click();
      await fiscal.getByText("APTech", { exact: true }).waitFor();
      await fiscal.getByText("Simples Nacional — ME/EPP", { exact: true }).waitFor();
      await fiscal.getByText("Cliente teste", { exact: true }).waitFor();
      await fiscal.getByText(/10,4/).waitFor();
      await fiscal.getByRole("button", { name: "Validar configuração" }).click();
      await fiscal.getByText(/Falta preencher/).waitFor();
      await national.fill("123");
      await save.click();
      await fiscal.getByText("Informe os 6 dígitos do código nacional.").waitFor();
      await page.waitForFunction((id) => document.activeElement?.id === id, await national.getAttribute("id"));
      assert.equal(saved, null);
      await national.fill("010701");
      await fiscal.getByLabel("Código IBGE do município").fill("3526902");
      await fiscal.getByLabel("Código de tributação municipal").fill("012");
      await fiscal.getByRole("button", { name: "Usar Americana/SP" }).click();
      await page.waitForFunction((id) => document.activeElement?.id === id, await incidence.getAttribute("id"));
      assert.equal(await incidence.inputValue(), "3501608");
      assert.equal(await municipal.innerText(), "Sem código municipal");
      await municipal.press("Enter");
      await page.getByRole("option", { name: "001 · Suporte ao usuário de TI", exact: true }).waitFor();
      await page.getByRole("option", { name: "008 · Suporte técnico em informática", exact: true }).click();
      assert.equal(await municipal.innerText(), "008");
      await national.fill("020101");
      assert.equal(await municipal.innerText(), "Sem código municipal");
      await municipal.click();
      await page.getByRole("option", { name: /001 · Pesquisa experimental/ }).waitFor();
      assert.equal(await page.getByRole("option", { name: /008/ }).count(), 0);
      await page.keyboard.press("Escape");
      await national.fill("010701");
      await choose(municipal, "008 · Suporte técnico em informática");
      await fiscal.getByText("UF: SP", { exact: true }).waitFor();
      await fiscal.getByLabel("CST de PIS/Cofins", { exact: true }).fill("00");
      await fiscal.getByLabel("CST de IBS/CBS", { exact: true }).fill("000");
      await fiscal.getByLabel("Modelo de descrição do serviço").fill("Suporte ");
      await fiscal.getByRole("button", { name: "Inserir competência", exact: true }).click();
      assert.equal(await fiscal.getByLabel("Modelo de descrição do serviço").inputValue(), "Suporte {COMPETENCIA}");
      await fiscal.getByText("Simular descrição da medição", { exact: true }).click();
      await fiscal.getByLabel("Competência", { exact: true }).fill("2026-12");
      await fiscal.getByText("Suporte 12/2026", { exact: true }).waitFor();
      assert.equal(await fiscal.evaluate((element) => element.scrollWidth > element.clientWidth), false);
      await fiscal.getByRole("heading", { name: "Configuração fiscal" }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `artifacts/contract-allocations/nfse-${width}-${colorScheme}.png` });
      await cadastroTab.click();
    }
    if (kind === "supplier") {
      await dialog.getByText("Descrição do contrato", { exact: true }).locator("..").locator("input,textarea").fill("Suporte e licenças");
      await dialog.getByText("Valor do contrato (R$)", { exact: true }).locator("..").locator("input").fill("100,01");
    }
    const bounds = await dialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    assert.equal(await dialog.evaluate((element) => element.scrollWidth > element.clientWidth), false);
    await categoryGroup.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `artifacts/contract-allocations/${kind}-${width}.png` });
    await save.click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(saved.category_allocations.map((row) => row.percentage), ["70", "30"]);
    assert.deepEqual(saved.cost_center_allocations.map((row) => row.percentage), ["60", "40"]);
    await page.getByRole("button", { name: "Editar contrato CONT-001", exact: true }).click();
    if (kind === "customer") {
      assert.equal(saved.nfse_municipal_tax_code, "008");
      assert.equal(saved.nfse_iss_incidence_municipality_code, "3501608");
      assert.equal(saved.nfse_service_municipality_code, "3526902");
      assert.deepEqual(saved.nfse_tax_parameters, { pisCofinsCst: "00", ibsCbsCst: "000" });
      await fiscalTab.click();
      assert.equal(await national.inputValue(), "010701");
      assert.equal(await incidence.inputValue(), "3501608");
      assert.equal(await municipal.innerText(), "008");
      await cadastroTab.click();
      await choose(billing, "Emitir recibo simples");
      assert.equal(await fiscalTab.count(), 0);
      await dialog.getByText(/dados da pré-configuração de NFS-e serão apagados/).waitFor();
      await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
      await page.getByRole("button", { name: "Editar contrato CONT-001", exact: true }).click();
      await fiscalTab.click();
      assert.equal(await national.inputValue(), "010701");
      assert.equal(await incidence.inputValue(), "3501608");
      assert.equal(await municipal.innerText(), "008");
      await cadastroTab.click();
      await choose(billing, "Emitir fatura");
    }
    assert.equal(await categoryGroup.locator("input").first().inputValue(), "70");
    assert.equal(await categoryGroup.locator("input").nth(1).inputValue(), "30");
    await categoryGroup.locator("input").first().fill("40");
    await categoryGroup.locator("input").nth(1).fill("60");
    await centerGroup.getByRole("button", { name: "Remover centros de custo 2", exact: true }).click();
    await centerGroup.locator("input").first().fill("100");
    await save.click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(saved.category_allocations.map((row) => row.percentage), ["40", "60"]);
    assert.deepEqual(saved.cost_center_allocations.map((row) => row.percentage), ["100"]);
    if (kind === "customer") {
      assert.equal(saved.billing_type, "invoice");
      assert.equal(saved.nfse_national_tax_code, null);
      assert.equal(saved.nfse_municipal_tax_code, null);
      assert.equal(saved.nfse_service_municipality_code, null);
      assert.equal(saved.nfse_iss_incidence_municipality_code, null);
      assert.equal(saved.nfse_tax_parameters, null);
      await page.getByRole("button", { name: "Editar contrato CONT-001", exact: true }).click();
      await choose(billing, "Emitir nota fiscal de serviço");
      await fiscalTab.click();
      assert.equal(await national.inputValue(), "");
      const location = fiscal.getByRole("combobox", { name: "País da prestação" });
      await location.press("ArrowDown");
      await page.getByRole("option", { name: "Exterior", exact: true }).click();
      await fiscal.getByLabel("Código ISO do país").fill("US");
      assert.equal(await fiscal.getByLabel("Código IBGE do município").count(), 0);
    }
    assert.deepEqual(errors, []);
    console.log(`PASS ${kind} allocation create/edit/remove at ${width}px`);
    await page.close();
  }
} catch (error) { if (active) { console.error(await active.locator("body").innerText()); await active.screenshot({ path: "artifacts/contract-allocations/failure.png" }); } throw error; }
finally { await browser.close(); }
