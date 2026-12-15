import { request } from 'node:https';
import { gzipSync } from 'node:zlib';

const endpoint = new URL(
  'https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional/',
);
const maxResponseBytes = 2 * 1024 * 1024;

type Credentials = { cert: string; key: string };

export function sendSignedDpsToHomologacao(
  signedXml: string,
  credentials: Credentials,
): Promise<{ status: number; body: unknown }> {
  const body = JSON.stringify({
    dpsXmlGZipB64: gzipSync(signedXml).toString('base64'),
  });
  return sefinRequest('POST', 'nfse', credentials, body);
}

export function getHomologacaoResource(path: string, credentials: Credentials) {
  if (!/^(?:dps\/[0-9A-Z]{42}|nfse\/[0-9A-Z]{50})$/.test(path)) {
    throw new Error('Identificador inválido para consulta à SEFIN.');
  }
  return sefinRequest('GET', path, credentials);
}

function sefinRequest(
  method: 'GET' | 'POST',
  path: string,
  credentials: Credentials,
  body?: string,
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(path, endpoint),
      {
        ...credentials,
        method,
        agent: false,
        signal: AbortSignal.timeout(20000),
        headers:
          body === undefined
            ? { Accept: 'application/json' }
            : {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'Content-Length': Buffer.byteLength(body),
              },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('error', reject);
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxResponseBytes) {
            res.destroy(new Error('Resposta da SEFIN excedeu o limite.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            resolve({
              status: res.statusCode ?? 0,
              body: JSON.parse(
                Buffer.concat(chunks).toString('utf8'),
              ) as unknown,
            });
          } catch {
            reject(new Error('A SEFIN retornou uma resposta inválida.'));
          }
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}
