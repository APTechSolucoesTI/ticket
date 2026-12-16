import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import {
  getSefinResource,
  sendSignedDps,
  type NfseEnvironment,
} from './sefin-nacional';

const authorization = z.object({
  tipoambiente: z.union([z.literal(1), z.literal(2)]),
  chaveacesso: z.string().regex(/^\d{9}[0-9A-Z]{14}\d{22}[0-9A-Z]{4}\d$/),
  nfsexmlgzipb64: z.string().min(1),
});

type Result =
  | { status: 'autorizada'; chave: string; xmlGzipBase64: string }
  | { status: 'rejeitada'; message: string }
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

function readAuthorization(
  body: unknown,
  dpsId: string,
  environment: NfseEnvironment,
) {
  const parsed = authorization.safeParse(normalizedBody(body));
  const expected = environment === 'producao' ? 1 : 2;
  if (!parsed.success || parsed.data.tipoambiente !== expected) return null;
  const data = parsed.data;
  const xml = gunzipSync(Buffer.from(data.nfsexmlgzipb64, 'base64'), {
    maxOutputLength: 4 * 1024 * 1024,
  }).toString('utf8');
  if (
    !xml.includes(dpsId) ||
    !xml.includes(data.chaveacesso) ||
    !xml.includes(`<tpAmb>${expected}</tpAmb>`)
  )
    return null;
  return {
    status: 'autorizada',
    chave: data.chaveacesso,
    xmlGzipBase64: data.nfsexmlgzipb64,
  } as const;
}

async function consultAuthorization(
  dpsId: string,
  credentials: { key: string; cert: string },
  environment: NfseEnvironment,
) {
  const lookup = await getSefinResource(
    'dps/' + dpsId.slice(3),
    credentials,
    environment,
  );
  const key = normalizedBody(lookup.body).chaveacesso;
  if (
    lookup.status !== 200 ||
    typeof key !== 'string' ||
    !/^[0-9A-Z]{50}$/.test(key)
  )
    return null;
  const note = await getSefinResource('nfse/' + key, credentials, environment);
  const authorized =
    note.status === 200
      ? readAuthorization(note.body, dpsId, environment)
      : null;
  return authorized?.chave === key ? authorized : null;
}

const rejection = z.array(z.record(z.string(), z.unknown())).min(1);

async function confirmRejection(
  body: unknown,
  dpsId: string,
  credentials: { key: string; cert: string },
  environment: NfseEnvironment,
) {
  const error = rejection.safeParse(normalizedBody(body).erros);
  if (!error.success) return null;
  const code = z
    .string()
    .regex(/^E\d{3,6}$/)
    .safeParse(normalizedBody(error.data[0]).codigo);
  if (!code.success) return null;
  const lookup = await getSefinResource(
    'dps/' + dpsId.slice(3),
    credentials,
    environment,
  );
  const lookupError = normalizedBody(normalizedBody(lookup.body).erro);
  if (lookup.status !== 404 || lookupError.codigo !== 'E2404') return null;
  const description = normalizedBody(error.data[0]).descricao;
  return {
    status: 'rejeitada',
    message:
      code.data +
      (typeof description === 'string'
        ? ' · ' + description.slice(0, 240)
        : ''),
  } as const;
}

export async function dispatchMeasurementDps(
  store: EmissionStore,
  dps: { id: string; signedXml: string },
  credentials: { key: string; cert: string },
  environment: NfseEnvironment = 'homologacao',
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
    let recovered: Awaited<ReturnType<typeof consultAuthorization>> = null;
    try {
      recovered = await consultAuthorization(
        reservation.dpsId,
        credentials,
        environment,
      );
    } catch {
      // A consulta é somente leitura. Uma falha preserva a reserva original.
    }
    if (recovered) {
      await store.record(reservation.dpsId, recovered);
      return {
        dpsId: reservation.dpsId,
        submitted: false,
        result: recovered,
      } as const;
    }
    return { dpsId: reservation.dpsId, submitted: false } as const;
  }
  if (reservation.dpsId !== dps.id) {
    throw new Error('A DPS assinada diverge da reserva.');
  }

  let result: Result = { status: 'pendente_consulta' };
  try {
    const response = await sendSignedDps(
      dps.signedXml,
      credentials,
      environment,
    );
    if (response.status >= 200 && response.status < 300) {
      result =
        readAuthorization(response.body, dps.id, environment) ??
        (await consultAuthorization(dps.id, credentials, environment)) ??
        result;
    } else if (response.status === 400 || response.status === 422) {
      result =
        (await confirmRejection(
          response.body,
          dps.id,
          credentials,
          environment,
        )) ?? result;
    }
  } catch {
    // A conexão pode cair depois que a SEFIN recebe a DPS. A reserva permanece.
  }
  await store.record(dps.id, result);
  return { dpsId: dps.id, submitted: true, result } as const;
}
