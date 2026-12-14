export const AMERICANA_IBGE_CODE = "3501608";

// Desdobramentos da NFS-e Nacional para Americana, consultados em 14/12/2026.
// Referência: https://buscadorncm.com.br/iss/sp/americana
type MunicipalTaxOption = { code: string; description?: string };

const americanaCodes: Readonly<Record<string, readonly MunicipalTaxOption[]>> = {
  "010701": [
    { code: "001", description: "Suporte ao usuário de TI" },
    { code: "008", description: "Suporte técnico em informática" },
  ],
  "020101": [{ code: "001", description: "Pesquisa experimental em ciências físicas e naturais" }],
  "040201": [
    { code: "001", description: "Atividades de laboratório clínico" },
    { code: "002", description: "Laboratórios clínicos" },
  ],
  "070104": [{ code: "001" }],
  "100102": [{ code: "009" }],
  "121101": [
    { code: "003", description: "Ensaios em voo" },
    { code: "004", description: "Pilotagem em competições automobilísticas" },
    { code: "005" },
  ],
  "141401": [{ code: "001", description: "Reboque de veículos" }],
  "141402": [{ code: "001", description: "Carga e descarga" }],
  "141403": [
    { code: "001", description: "Guincho no município, vinculado à obra" },
    { code: "002", description: "Outros serviços especializados de construção" },
    { code: "005", description: "Guincho no município, vinculado à obra" },
  ],
  "141404": [
    { code: "001", description: "Içamento com guindaste, vinculado à obra" },
    { code: "002", description: "Operação e fornecimento de equipamentos de elevação em obras" },
    { code: "006", description: "Içamento com guindaste, vinculado à obra" },
  ],
  "160201": [
    { code: "035", description: "Pilotagem de aeronaves" },
    { code: "036", description: "Pilotagem comercial fora de linhas aéreas" },
    { code: "037", description: "Pilotagem comercial de helicópteros fora de linhas aéreas" },
    { code: "038", description: "Pilotagem fluvial" },
    { code: "039", description: "Operação de trator agrícola" },
    { code: "040" },
  ],
  "170601": [{ code: "013", description: "Edição de mídia audiovisual" }, { code: "014" }],
  "172501": [{ code: "001" }],
  "320101": [{ code: "001" }],
  "370101": [{ code: "017" }],
};

export function getMunicipalTaxOptions(incidenceMunicipality: string, nationalTaxCode: string) {
  const code = nationalTaxCode.trim();
  if (incidenceMunicipality.trim() !== AMERICANA_IBGE_CODE || !/^[0-9]{6}$/.test(code)) {
    return [];
  }
  return americanaCodes[code] ?? [];
}
