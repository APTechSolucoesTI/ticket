// Tabela 11-2 do MOC dos DF-e, conforme Informe Técnico 2025.002 v1.71.
// https://moc.sped.fazenda.pr.gov.br/BPe/TabelasEInformacoes.html#_11-2-c%C3%B3digo-de-situa%C3%A7%C3%A3o-tribut%C3%A1ria-do-ibs-e-da-cbs-cst
export const ibsCbsCstCatalog: Readonly<Record<string, string>> = {
  "000": "Tributação integral",
  "010": "Alíquotas uniformes",
  "011": "Alíquotas uniformes reduzidas",
  "200": "Alíquota reduzida",
  "220": "Alíquota fixa",
  "221": "Alíquota fixa proporcional",
  "222": "Redução da base de cálculo",
  "400": "Isenção",
  "410": "Imunidade e não incidência",
  "510": "Diferimento",
  "515": "Diferimento com alíquota reduzida",
  "550": "Suspensão",
  "620": "Tributação monofásica",
  "800": "Transferência de crédito",
  "810": "Ajuste de IBS na Zona Franca de Manaus",
  "811": "Ajustes",
  "820": "Tributação em documento específico",
  "830": "Exclusão da base de cálculo",
};
