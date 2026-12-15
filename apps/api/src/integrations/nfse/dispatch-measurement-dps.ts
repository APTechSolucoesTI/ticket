import { z } from 'zod';
import { sendSignedDpsToHomologacao } from './sefin-homologacao';

const authorization = z.object({
  tipoAmbiente: z.literal(2),
  idDps: z.string(),
  chaveAcesso: z.string().regex(/^\d{9}[0-9A-Z]{14}\d{22}[0-9A-Z]{4}\d$/),
  nfseXmlGZipB64: z.string().min(1),
});

type Result =
  | { status: 'autorizada'; chave: string; xmlGzipBase64: string }
  | { status: 'pendente_consulta' };

type Reservation = { dpsId: string; created: boolean };

type EmissionStore = {
  reserve: (dpsId: string) => Promise<Reservation>;
  record: (dpsId: string, result: Result) => Promise<void>;
};

export async function dispatchMeasurementDps(
  store: EmissionStore,
  dps: { id: string; signedXml: string },
  credentials: { key: string; cert: string },
) {
  const reservation = await store.reserve(dps.id);
  if (!reservation.created) {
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
    const parsed = authorization.safeParse(response.body);
    if (
      response.status >= 200 &&
      response.status < 300 &&
      parsed.success &&
      parsed.data.idDps === dps.id
    ) {
      result = {
        status: 'autorizada',
        chave: parsed.data.chaveAcesso,
        xmlGzipBase64: parsed.data.nfseXmlGZipB64,
      };
    }
  } catch {
    // A conexão pode cair depois que a SEFIN recebe a DPS. A reserva permanece.
  }
  await store.record(dps.id, result);
  return { dpsId: dps.id, submitted: true, result } as const;
}
