import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import {
  getHomologacaoResource,
  sendSignedDpsToHomologacao,
} from './sefin-homologacao';

const authorization = z.object({
  tipoambiente: z.literal(2),
  chaveacesso: z.string().regex(/^\d{9}[0-9A-Z]{14}\d{22}[0-9A-Z]{4}\d$/),
  nfsexmlgzipb64: z.string().min(1),
});

type Result =
  | { status: 'autorizada'; chave: string; xmlGzipBase64: string }
  | { status: 'pendente_consulta' };

type Reservation = { dpsId: string; created: boolean; authorizedKey?: string };

type EmissionStore = {
  reserve: (dpsId: string) => Promise<Reservation>;
  record: (dpsId: string, result: Result) => Promise<void>;
};

function normalizedBody(body: unknown) {
  const parsed = z.record(z.string(), z.unknown()).safeParse(body);
  return parsed.success
    ? Object.fromEntries(
        Object.entries(parsed.data).map(([key, value]) => [
          key.toLowerCase(),
          value,
        ]),
      )
    : {};
}

function readAuthorization(body: unknown, dpsId: string) {
  const parsed = authorization.safeParse(normalizedBody(body));
  if (!parsed.success) return null;
  const data = parsed.data;
  const xml = gunzipSync(Buffer.from(data.nfsexmlgzipb64, 'base64'), {
    maxOutputLength: 4 * 1024 * 1024,
  }).toString('utf8');
  if (
    !xml.includes(dpsId) ||
    !xml.includes(data.chaveacesso) ||
    !xml.includes('<tpAmb>2</tpAmb>')
  )
    return null;
  return {
    status: 'autorizada',
    chave: data.chaveacesso,
    xmlGzipBase64: data.nfsexmlgzipb64,
  } as const;
}

export async function dispatchMeasurementDps(
  store: EmissionStore,
  dps: { id: string; signedXml: string },
  credentials: { key: string; cert: string },
) {
  const reservation = await store.reserve(dps.id);
  if (!reservation.created) {
    if (reservation.authorizedKey) {
      return {
        dpsId: reservation.dpsId,
        submitted: false,
        result: { status: 'autorizada', chave: reservation.authorizedKey },
      } as const;
    }
    return { dpsId: reservation.dpsId, submitted: false } as const;
  }
  if (reservation.dpsId !== dps.id) {
    throw new Error('A DPS assinada diverge da reserva.');
  }

  let result: Result = { status: 'pendente_consulta' };
  try {
    const response = await sendSignedDpsToHomologacao(
      dps.signedXml,
      credentials,
    );
    if (response.status >= 200 && response.status < 300) {
      const direct = readAuthorization(response.body, dps.id);
      if (direct) {
        result = direct;
      } else {
        const lookup = await getHomologacaoResource(
          'dps/' + dps.id.slice(3),
          credentials,
        );
        const key = normalizedBody(lookup.body).chaveacesso;
        if (
          lookup.status === 200 &&
          typeof key === 'string' &&
          /^[0-9A-Z]{50}$/.test(key)
        ) {
          const note = await getHomologacaoResource('nfse/' + key, credentials);
          const authorized =
            note.status === 200 ? readAuthorization(note.body, dps.id) : null;
          if (authorized?.chave === key) result = authorized;
        }
      }
    }
  } catch {
    // A conexão pode cair depois que a SEFIN recebe a DPS. A reserva permanece.
  }
  await store.record(dps.id, result);
  return { dpsId: dps.id, submitted: true, result } as const;
}
