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
      if (url.includes("/rest/v1/equipments?")) return route.fulfill({ json: [
        { id: "ca900000-0000-4000-8000-000000000001", name: "Servidor ativo", status: "active" },
        { id: "ca900000-0000-4000-8000-000000000002", name: "Servidor inativo", status: "inactive" },
      ] });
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
    const national = fiscal.getByRole("combobox", { name: "Código de Tributação Nacional" });
    const nbs = fiscal.getByRole("combobox", { name: "Item da NBS correspondente ao serviço/fornecimento prestado" });
    const cst = fiscal.getByRole("combobox", { name: "Código de Situação Tributária (IBS/CBS)", exact: true });
    const codeSearch = page.getByPlaceholder("Buscar por código ou descrição…");
    const nationalSearch = page.getByRole("dialog", { name: "Selecionar código de tributação nacional", exact: true }).getByPlaceholder("Buscar por código ou descrição…");
    const people = fiscal.getByRole("region", { name: "Pessoas", exact: true });
    const service = fiscal.getByRole("region", { name: "Serviço", exact: true });
    const values = fiscal.getByRole("region", { name: "Valores", exact: true });
    const recipient = people.getByRole("combobox", { name: /o destinatário é o próprio adquirente/ });
    async function searchFiscalCode(trigger, query, option, search = codeSearch) {
      await trigger.click();
      await search.fill(query);
      await page.getByRole("option", { name: option }).click();
    }
    const incidence = fiscal.getByRole("combobox", { name: "Município de incidência do ISSQN", exact: true });
    const incidenceSearch = page.getByRole("dialog", { name: "Selecionar município de incidência do issqn", exact: true }).getByPlaceholder("Buscar município por nome ou código…");
    const placeOfService = fiscal.getByRole("combobox", { name: "Município da prestação (código IBGE)" });
    const placeSearch = page.getByRole("dialog", { name: "Selecionar município da prestação (código ibge)", exact: true }).getByPlaceholder("Buscar município por nome ou código…");
    const nbsSearch = page.getByRole("dialog", { name: "Selecionar item da nbs correspondente ao serviço/fornecimento prestado", exact: true }).getByPlaceholder("Buscar por código ou descrição…");
    const nbsSupport = /^1\.1501\.30\.00 - Serviços de suporte/;
    const validationError = page.getByRole("alert", { name: "Corrija a configuração da NFS-e", exact: true });
    async function expectFiscalError(field, message) {
      await validationError.getByText(message, { exact: true }).waitFor();
      await page.waitForFunction((id) => document.activeElement?.id === id, await field.getAttribute("id"));
      await page.keyboard.press("Escape");
      await validationError.waitFor({ state: "hidden" });
      await dialog.waitFor();
    }
    const americana = "3501608 - Americana/SP";
    const supportMunicipal = "008 - Suporte técnico em informática";
    const supportNational = /^01\.07\.01 - Suporte técnico em informática/;
    const municipal = fiscal.getByRole("combobox", { name: "Código de Tributação Municipal" });
    if (kind === "customer") {
      assert.equal(await fiscalTab.count(), 0);
      await choose(billing, "Emitir nota fiscal de serviço");
      await fiscalTab.click();
      assert.deepEqual(await fiscal.getByRole("heading", { level: 3 }).allTextContents(), ["Pessoas", "Serviço", "Valores"]);
      await people.getByText("Emitente da NFS-e", { exact: true }).waitFor();
      await people.getByText("Tomador/adquirente do serviço", { exact: true }).waitFor();
      await people.getByText("APTech", { exact: true }).waitFor();
      const serviceGroups = service.getByRole("group", { name: /Local do fornecimento|Serviço\/fornecimento prestado/ });
      assert.equal(await serviceGroups.count(), 2);
      assert.equal(await serviceGroups.first().getByRole("combobox", { name: "País", exact: true }).count(), 1);
      assert.equal(await serviceGroups.nth(1).getByRole("combobox", { name: "Código de Situação Tributária (IBS/CBS)", exact: true }).count(), 1);
      await service.getByLabel("Código de Classificação Tributária (IBS/CBS)", { exact: true }).fill("000001");
      await service.getByLabel("Código indicador da operação", { exact: true }).fill("100301");
      await choose(recipient, "Sim");
      await fiscal.getByText("Simples Nacional — ME/EPP", { exact: true }).waitFor();
      await fiscal.getByText("Cliente teste", { exact: true }).waitFor();
      await fiscal.getByText(/10,4/).waitFor();
      assert.equal(await fiscal.getByRole("button", { name: "Validar configuração" }).count(), 0);
      assert.equal(await national.innerText(), "A definir");
      assert.equal(await nbs.innerText(), "A definir");
      assert.equal(await cst.innerText(), "A definir");
      const insertQuantity = fiscal.getByRole("button", { name: "Inserir Qtde Vinculada", exact: true });
      assert.equal(await insertQuantity.count(), 0);
      await cadastroTab.click();
      const model = dialog.getByText("Modelo de cobrança *", { exact: true }).locator("..").getByRole("combobox");
      await choose(model, "Por equipamento vinculado");
      await dialog.getByRole("checkbox", { name: /^Servidor ativo/ }).check();
      await dialog.getByRole("checkbox", { name: /^Servidor inativo/ }).check();
      await fiscalTab.click();
      const description = fiscal.getByLabel("Descrição do serviço/fornecimento");
      await description.fill("Equipamentos: ");
      await insertQuantity.click();
      assert.equal(await description.inputValue(), "Equipamentos: {QTDE_VINCULADA}");
      await fiscal.getByText("Simular descrição da medição", { exact: true }).click();
      await fiscal.getByText("Equipamentos: 1", { exact: true }).waitFor();
      await description.fill("");
      await cadastroTab.click();
      await choose(model, "Pacote de horas");
      await fiscalTab.click();
      assert.equal(await insertQuantity.count(), 0);
      await cadastroTab.click();
      await save.click();
      await expectFiscalError(placeOfService, "Selecione o município da prestação.");
      assert.equal(saved, null);
      await searchFiscalCode(placeOfService, "limeira sp", /^3526902 - Limeira\/SP$/, placeSearch);
      assert.equal(await placeOfService.innerText(), "3526902 - Limeira/SP");
      await choose(placeOfService, "A definir");
      await searchFiscalCode(placeOfService, "3526902", /^3526902 - Limeira\/SP$/, placeSearch);
      await save.click();
      await expectFiscalError(national, "Selecione o Código de Tributação Nacional.");
      assert.equal(saved, null);
      await searchFiscalCode(national, "01.07.01", supportNational, nationalSearch);
      assert.match(await national.innerText(), supportNational);
      const selectedNational = national.locator("span[title]");
      assert.match(await selectedNational.getAttribute("title"), supportNational);
      assert.equal(await selectedNational.evaluate((node) => getComputedStyle(node).whiteSpace), "nowrap");
      await save.click();
      await expectFiscalError(nbs, "Selecione o item da NBS.");
      assert.equal(saved, null);
      await nbs.click();
      await nbsSearch.fill("sem resultado zzz");
      await page.getByText("Nenhuma opção encontrada.", { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await nbsSearch.waitFor({ state: "hidden" });
      await searchFiscalCode(nbs, "suporte em tecnologia da informacao", nbsSupport, nbsSearch);
      await choose(nbs, "A definir");
      assert.equal(await nbs.innerText(), "A definir");
      await searchFiscalCode(nbs, "1.1501.30.00", nbsSupport, nbsSearch);
      assert.match(await nbs.innerText(), nbsSupport);
      assert.match(await nbs.locator("span[title]").getAttribute("title"), nbsSupport);
      await searchFiscalCode(incidence, "limeira sp", /^3526902 - Limeira\/SP$/, incidenceSearch);
      assert.equal(await incidence.innerText(), "3526902 - Limeira/SP");
      await fiscal.getByLabel("Código de Tributação Municipal").fill("012");
      await searchFiscalCode(incidence, "americana", /^3501608 - Americana\/SP$/, incidenceSearch);
      assert.equal(await incidence.innerText(), americana);
      assert.equal(await municipal.innerText(), "Sem código municipal");
      const municipalId = await municipal.getAttribute("id");
      const beforeIncidence = await incidence.evaluate((node, previousId) =>
        Boolean(document.getElementById(previousId).compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING),
      municipalId);
      assert.equal(beforeIncidence, true);
      const municipalBounds = await municipal.boundingBox();
      const incidenceBounds = await incidence.boundingBox();
      assert.ok(width >= 640 ? municipalBounds.x < incidenceBounds.x : municipalBounds.y < incidenceBounds.y);
      await municipal.press("Enter");
      await page.getByRole("option", { name: "001 - Suporte ao usuário de TI", exact: true }).waitFor();
      await page.getByRole("option", { name: supportMunicipal, exact: true }).click();
      assert.equal(await municipal.innerText(), supportMunicipal);
      await searchFiscalCode(national, "020101", /^02\.01\.01 -/, nationalSearch);
      assert.equal(await municipal.innerText(), "Sem código municipal");
      await municipal.click();
      await page.getByRole("option", { name: /001 - Pesquisa experimental/ }).waitFor();
      assert.equal(await page.getByRole("option", { name: /008/ }).count(), 0);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: "Selecionar código de tributação municipal", exact: true }).waitFor({ state: "hidden" });
      await searchFiscalCode(national, "010701", supportNational, nationalSearch);
      await choose(municipal, supportMunicipal);
      await searchFiscalCode(incidence, "3526902", /^3526902 - Limeira\/SP$/, incidenceSearch);
      assert.equal(await fiscal.getByLabel("Código de Tributação Municipal").inputValue(), "");
      await searchFiscalCode(incidence, "3501608", /^3501608 - Americana\/SP$/, incidenceSearch);
      assert.equal(await municipal.innerText(), "Sem código municipal");
      await choose(municipal, supportMunicipal);
      assert.equal(await placeOfService.innerText(), "3526902 - Limeira/SP");
      const iss = values.getByRole("group", { name: "ISSQN", exact: true });
      await choose(iss.getByRole("combobox", { name: "Tributação do ISSQN sobre o serviço prestado" }), "Operação tributável");
      await choose(iss.getByRole("combobox", { name: "Retenção do ISSQN pelo tomador ou intermediário" }), "Não retido");
      await values.getByRole("group", { name: "Outros tributos" }).getByLabel("Situação Tributária do PIS/COFINS", { exact: true }).fill("00");
      await values.getByRole("group", { name: "Valor aproximado dos tributos" }).getByText("Alíquota no Simples Nacional").waitFor();
      await cst.press("ArrowDown");
      await page.getByRole("option", { name: "000 · Tributação integral", exact: true }).waitFor();
      await page.screenshot({ path: "artifacts/contract-allocations/nfse-cst-" + width + "-" + colorScheme + ".png", animations: "disabled" });
      await codeSearch.fill("tributacao integral");
      await page.getByRole("option", { name: "000 · Tributação integral", exact: true }).waitFor();
      await page.getByRole("button", { name: "Concluir", exact: true }).click();
      assert.equal(await cst.innerText(), "000");
      await fiscal.getByLabel("Descrição do serviço/fornecimento").fill("Suporte ");
      await fiscal.getByRole("button", { name: "Inserir competência", exact: true }).click();
      assert.equal(await fiscal.getByLabel("Descrição do serviço/fornecimento").inputValue(), "Suporte {COMPETENCIA}");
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
      assert.equal(saved.nfse_national_tax_code, "010701");
      assert.equal(saved.nfse_nbs_code, "115013000");
      assert.equal(saved.nfse_municipal_tax_code, "008");
      assert.equal(saved.nfse_iss_incidence_municipality_code, "3501608");
      assert.equal(saved.nfse_service_municipality_code, "3526902");
      assert.equal(saved.nfse_iss_taxation, "1");
      assert.equal(saved.nfse_iss_withholding, "1");
      assert.deepEqual(saved.nfse_tax_parameters, {
        pisCofinsCst: "00", ibsCbsCst: "000", ibsCbsClassification: "000001",
        ibsCbsOperation: "100301", recipient: "0",
      });
      await fiscalTab.click();
      assert.match(await national.innerText(), supportNational);
      assert.match(await nbs.innerText(), nbsSupport);
      assert.equal(await cst.innerText(), "000");
      assert.equal(await incidence.innerText(), americana);
      assert.equal(await municipal.innerText(), supportMunicipal);
      await cadastroTab.click();
      await choose(billing, "Emitir recibo simples");
      assert.equal(await fiscalTab.count(), 0);
      await dialog.getByText(/dados da pré-configuração de NFS-e serão apagados/).waitFor();
      await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
      await page.getByRole("button", { name: "Editar contrato CONT-001", exact: true }).click();
      await fiscalTab.click();
      assert.match(await national.innerText(), supportNational);
      assert.match(await nbs.innerText(), nbsSupport);
      assert.equal(await cst.innerText(), "000");
      assert.equal(await recipient.innerText(), "Sim");
      assert.equal(await incidence.innerText(), americana);
      assert.equal(await municipal.innerText(), supportMunicipal);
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
      assert.equal(await national.innerText(), "A definir");
      const location = fiscal.getByRole("combobox", { name: "País", exact: true });
      await location.press("ArrowDown");
      await page.getByRole("option", { name: "Exterior", exact: true }).click();
      const countryCode = fiscal.getByLabel("Código ISO do país");
      await countryCode.fill("1");
      await save.click();
      await expectFiscalError(countryCode, "Informe o código ISO de um país estrangeiro com duas letras.");
      assert.equal(saved.billing_type, "invoice");
      await countryCode.fill("US");
      assert.equal(await fiscal.getByLabel("Município da prestação (código IBGE)").count(), 0);
      if (width === 1440) {
        rows = [{ ...rows[0], billing_type: "service_invoice", nfse_national_tax_code: "999999", nfse_nbs_code: "999999999", nfse_service_municipality_code: "3526902", nfse_service_description: "Suporte", nfse_iss_taxation: "1", nfse_iss_withholding: "1", nfse_tax_parameters: { ibsCbsCst: "999" } }];
        await page.reload();
        await page.getByRole("button", { name: "Editar contrato CONT-001", exact: true }).click();
        await fiscalTab.click();
        assert.equal(await national.innerText(), "99.99.99 - Código gravado fora do catálogo.");
        assert.equal(await nbs.innerText(), "9.9999.99.99 - Código gravado fora do catálogo.");
        assert.equal(await cst.innerText(), "999");
        assert.equal(await fiscal.getByText("Código gravado fora do catálogo.", { exact: true }).count(), 1);
        await save.click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(saved.nfse_national_tax_code, "999999");
        assert.equal(saved.nfse_nbs_code, "999999999");
        assert.equal(saved.nfse_tax_parameters.ibsCbsCst, "999");
      }
    }
    assert.deepEqual(errors, []);
    console.log(`PASS ${kind} allocation create/edit/remove at ${width}px`);
    await page.close();
  }
} catch (error) { if (active) { console.error(await active.locator("body").innerText()); await active.screenshot({ path: "artifacts/contract-allocations/failure.png" }); } throw error; }
finally { await browser.close(); }
