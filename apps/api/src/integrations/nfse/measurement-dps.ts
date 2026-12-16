import { z } from 'zod';

const municipality = z.string().regex(/^\d{7}$/);
const cnpj = z.string().regex(/^[0-9A-Z]{12}\d{2}$/);
const money = z.string().regex(/^\d{1,13}\.\d{2}$/);
const inputSchema = z.object({
  environment: z.enum(['1', '2']).default('2'),
  issuedAt: z.iso
    .datetime({ offset: true, precision: 0 })
    .refine((date) => /[+-]\d{2}:00$/.test(date)),
  competence: z.iso.date(),
  series: z.string().regex(/^\d{1,4}$|^[0-8]\d{4}$/),
  number: z.string().regex(/^[1-9]\d{0,14}$/),
  issuerMunicipality: municipality,
  serviceMunicipality: municipality,
  issuerCnpj: cnpj,
  customerDocument: z.union([cnpj, z.string().regex(/^\d{11}$/)]),
  customerName: z.string().trim().min(1).max(150),
  nationalTaxCode: z.string().regex(/^\d{6}$/),
  municipalTaxCode: z
    .string()
    .regex(/^\d{3}$/)
    .optional(),
  nbs: z
    .string()
    .regex(/^\d{9}$/)
    .optional(),
  description: z.string().trim().min(1).max(2000),
  amount: money.refine((v) => Number(v) > 0),
  simplesRegime: z.literal('3'),
  simplesAssessment: z.enum(['1', '2', '3']),
  specialRegime: z.string().regex(/^\d{1,2}$/),
  simplesApproximateTax: money.refine((v) => Number(v) <= 100),
  issWithholding: z.enum(['1', '2', '3']),
  issRate: money.refine((v) => Number(v) <= 100).optional(),
  pisCofins: z
    .object({
      cst: z.string().regex(/^\d{2}$/),
      base: money,
      pisRate: money.refine((v) => Number(v) <= 100),
      cofinsRate: money.refine((v) => Number(v) <= 100),
      pisAmount: money,
      cofinsAmount: money,
      withholding: z.string().regex(/^\d$/),
    })
    .optional(),
});

const xmlEscapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function element(name: string, value: string | undefined) {
  return value === undefined
    ? ''
    : '<' +
        name +
        '>' +
        value.replace(/[&<>"']/g, (character) => xmlEscapes[character]) +
        '</' +
        name +
        '>';
}

export function buildMeasurementDps(data: z.input<typeof inputSchema>) {
  const input = inputSchema.parse(data);
  const id =
    'DPS' +
    input.issuerMunicipality +
    '2' +
    input.issuerCnpj +
    input.series.padStart(5, '0') +
    input.number.padStart(15, '0');

  const issuer =
    '<prest>' +
    element('CNPJ', input.issuerCnpj) +
    '<regTrib>' +
    element('opSimpNac', input.simplesRegime) +
    element('regApTribSN', input.simplesAssessment) +
    element('regEspTrib', input.specialRegime) +
    '</regTrib></prest>';

  const customer =
    '<toma>' +
    element(
      input.customerDocument.length === 11 ? 'CPF' : 'CNPJ',
      input.customerDocument,
    ) +
    element('xNome', input.customerName) +
    '</toma>';

  const service =
    '<serv><locPrest>' +
    element('cLocPrestacao', input.serviceMunicipality) +
    '</locPrest><cServ>' +
    element('cTribNac', input.nationalTaxCode) +
    element('cTribMun', input.municipalTaxCode) +
    element('cNBS', input.nbs) +
    element('xDescServ', input.description) +
    '</cServ></serv>';

  const values =
    '<valores><vServPrest>' +
    element('vServ', input.amount) +
    '</vServPrest><trib><tribMun><tribISSQN>1</tribISSQN>' +
    element('tpRetISSQN', input.issWithholding) +
    element('pAliq', input.issRate) +
    '</tribMun>' +
    renderPisCofins(input.pisCofins) +
    '<totTrib>' +
    element('pTotTribSN', input.simplesApproximateTax) +
    '</totTrib></trib></valores>';

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.02">' +
    '<infDPS Id="' +
    id +
    '">' +
    element('tpAmb', input.environment) +
    element('dhEmi', input.issuedAt) +
    '<verAplic>APTicket</verAplic>' +
    element('serie', input.series) +
    element('nDPS', input.number) +
    element('dCompet', input.competence) +
    '<tpEmit>1</tpEmit><finNFSe>0</finNFSe>' +
    element('cLocEmi', input.issuerMunicipality) +
    issuer +
    customer +
    '<indDest>0</indDest>' +
    service +
    values +
    '</infDPS></DPS>';
  return { id, xml };
}

function renderPisCofins(data: z.output<typeof inputSchema>['pisCofins']) {
  if (!data) return '';
  return (
    '<tribFed><piscofins>' +
    element('CST', data.cst) +
    element('vBCPisCofins', data.base) +
    element('pAliqPis', data.pisRate) +
    element('pAliqCofins', data.cofinsRate) +
    element('vPis', data.pisAmount) +
    element('vCofins', data.cofinsAmount) +
    element('tpRetPisCofins', data.withholding) +
    '</piscofins></tribFed>'
  );
}

export function fiscalTimestamp(timestamp = Date.now()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  });
  const parts = Object.fromEntries(
    formatter
      .formatToParts(new Date(timestamp))
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${parts.timeZoneName.replace('GMT', '')}`;
}
