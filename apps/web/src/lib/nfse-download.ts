import logoUrl from "@/assets/nfse-horizontal.png";

const namespace = "http://www.sped.fazenda.gov.br/nfse";

export function nfseConsultationUrl(key: string, environment: "producao" | "homologacao") {
  const host = environment === "producao" ? "www.nfse.gov.br" : "www.producaorestrita.nfse.gov.br";
  return `https://${host}/ConsultaPublica/?tpc=1&chave=${encodeURIComponent(key)}`;
}

export function downloadNfseXml(xml: string, key: string) {
  const url = URL.createObjectURL(new Blob([xml], { type: "application/xml;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `NFSe-${key}.xml`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function child(node: Element | undefined, name: string) {
  return Array.from(node?.children ?? []).find(
    (element) => element.namespaceURI === namespace && element.localName === name,
  );
}

function field(node: Element | undefined, path: string) {
  return path.split("/").reduce(child, node)?.textContent?.trim() ?? "";
}

function date(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}:\d{2}))?/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}${match[4] ? " " + match[4] : ""}` : value;
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = (value: string) => (value ? brl.format(Number(value)) : "");

export async function downloadNfsePdf(
  xml: string,
  key: string,
  environment: "producao" | "homologacao",
  qrImage: string,
) {
  const root = new DOMParser().parseFromString(xml, "application/xml").documentElement;
  const note = child(root, "infNFSe");
  const dps = child(child(note, "DPS"), "infDPS");
  if (
    root.localName !== "NFSe" ||
    note?.getAttribute("Id") !== "NFS" + key ||
    field(dps, "tpAmb") !== (environment === "producao" ? "1" : "2")
  )
    throw new Error("O XML autorizado diverge da nota selecionada.");

  const [{ jsPDF }, logo] = await Promise.all([import("jspdf"), fetch(logoUrl)]);
  if (!logo.ok) throw new Error("Não foi possível carregar a identificação do DANFSe.");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const width = pageWidth - 20;
  const logoBytes = new Uint8Array(await logo.arrayBuffer());
  const logoSize = pdf.getImageProperties(logoBytes);
  pdf.addImage(logoBytes, "PNG", 10, 10, 40, (40 * logoSize.height) / logoSize.width);
  pdf.setFont("helvetica", "bold").setFontSize(11);
  pdf.text("DANFSe v2.1", pageWidth / 2, 14, { align: "center" });
  pdf.setFontSize(9);
  pdf.text("Documento Auxiliar da NFS-e", pageWidth / 2, 19, { align: "center" });
  if (environment === "homologacao") {
    pdf.setTextColor(165, 15, 15);
    pdf.text("NFS-e SEM VALIDADE JURÍDICA", pageWidth / 2, 24, { align: "center" });
    pdf.setTextColor(0);
  }
  pdf.setFont("helvetica", "normal").setFontSize(7);
  pdf.text(pdf.splitTextToSize(field(note, "xLocEmi"), 42), 158, 13);
  pdf.text(environment === "producao" ? "Produção" : "Homologação", 158, 21);

  let y = 31;
  const line = (label: string, value: string, span = width) => {
    if (!value) return;
    pdf.setFont("helvetica", "normal").setFontSize(9);
    const content = pdf.splitTextToSize(value, span) as string[];
    if (y > 270) {
      pdf.addPage();
      y = 12;
    }
    pdf.setFont("helvetica", "bold").setFontSize(7);
    pdf.text(label, 10, y);
    y += 4;
    pdf.setFont("helvetica", "normal").setFontSize(9);
    for (const text of content) {
      if (y > 282) {
        pdf.addPage();
        y = 12;
      }
      pdf.text(text, 10, y);
      y += 4;
    }
    y += 2;
  };
  const section = (title: string) => {
    if (y > 264) {
      pdf.addPage();
      y = 12;
    }
    pdf.setFillColor(238, 242, 245);
    pdf.rect(10, y - 3, width, 6, "F");
    pdf.setFont("helvetica", "bold").setFontSize(8);
    pdf.text(title, 12, y + 1);
    y += 9;
  };
  const party = (label: string, entity: Element | undefined) => {
    if (!entity) return;
    section(label);
    line("Nome / Razão Social", field(entity, "xNome"));
    line("CPF / CNPJ", field(entity, "CNPJ") || field(entity, "CPF"));
    line("Inscrição Municipal", field(entity, "IM"));
    const address = child(entity, "enderNac") ?? child(entity, "end");
    line(
      "Endereço",
      ["xLgr", "nro", "xCpl", "xBairro", "cMun", "UF", "CEP"]
        .map((tag) => field(address, tag) || field(address, "endNac/" + tag))
        .filter(Boolean)
        .join(", "),
    );
    line("Contato", [field(entity, "fone"), field(entity, "email")].filter(Boolean).join(" · "));
  };

  pdf.addImage(qrImage, "PNG", 174, y - 2, 20, 20);
  pdf.setFont("helvetica", "normal").setFontSize(6);
  pdf.text(["Consulte a autenticidade", "no Portal Nacional da NFS-e."], 165, y + 22);
  pdf.link(171, y - 3, 26, 27, { url: nfseConsultationUrl(key, environment) });
  line("Chave de Acesso da NFS-e", key, 140);
  line(
    "Número da NFS-e / Competência",
    [field(note, "nNFSe"), date(field(dps, "dCompet"))].join(" · "),
    140,
  );
  line(
    "Número e Série da DPS / Emissão",
    [field(dps, "nDPS"), field(dps, "serie"), date(field(dps, "dhEmi"))]
      .filter(Boolean)
      .join(" · "),
    140,
  );
  line("Processamento da NFS-e", date(field(note, "dhProc")), 140);
  party("PRESTADOR DO SERVIÇO", child(note, "emit"));
  party("TOMADOR DO SERVIÇO", child(dps, "toma"));
  party("INTERMEDIÁRIO DO SERVIÇO", child(dps, "interm"));

  section("SERVIÇO PRESTADO");
  const service = child(child(dps, "serv"), "cServ");
  line(
    "Código de Tributação Nacional",
    [field(service, "cTribNac"), field(note, "xTribNac")].filter(Boolean).join(" · "),
  );
  line(
    "Código de Tributação Municipal",
    [field(service, "cTribMun"), field(note, "xTribMun")].filter(Boolean).join(" · "),
  );
  line("Item da NBS", [field(service, "cNBS"), field(note, "xNBS")].filter(Boolean).join(" · "));
  line(
    "Município da Prestação / Incidência do ISSQN",
    [field(note, "xLocPrestacao"), field(note, "xLocIncid")].filter(Boolean).join(" · "),
  );
  line("Descrição do Serviço", field(service, "xDescServ"));

  section("TRIBUTAÇÃO E VALORES");
  const taxes = child(child(dps, "valores"), "trib");
  const values = child(note, "valores");
  line("Valor do Serviço", money(field(dps, "valores/vServPrest/vServ")));
  line("Base de Cálculo do ISSQN", money(field(values, "vBC")));
  line("Alíquota Aplicada do ISSQN", field(values, "pAliqAplic"));
  line("Valor do ISSQN", money(field(values, "vISSQN")));
  line("Total de Retenções", money(field(values, "vTotalRet")));
  const rate = field(taxes, "totTrib/pTotTribSN");
  line("Alíquota Aproximada do Simples Nacional", rate ? rate.replace(".", ",") + "%" : "");
  line("Valor Líquido da NFS-e", money(field(values, "vLiq")));
  const additional = field(dps, "serv/infoCompl/xInfComp");
  if (additional) {
    section("INFORMAÇÕES COMPLEMENTARES");
    line("Informações da Nota", additional);
  }
  pdf.save(`DANFSe-${key}.pdf`);
}
