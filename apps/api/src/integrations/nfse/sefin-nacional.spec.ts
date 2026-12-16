import { EventEmitter } from 'node:events';
import type { RequestOptions } from 'node:https';
import { gunzipSync } from 'node:zlib';
import { sendSignedDps } from './sefin-nacional';

describe('SEFIN Nacional', () => {
  it.each([
    [
      'homologacao',
      'sefin.producaorestrita.nfse.gov.br',
      '/API/SefinNacional/nfse',
    ],
    ['producao', 'sefin.nfse.gov.br', '/v2/nfse'],
  ] as const)(
    'envia o XML compactado em %s',
    async (environment, host, path) => {
      const xml = '<DPS>fixture</DPS>';
      const https =
        jest.requireActual<typeof import('node:https')>('node:https');
      const request = jest.spyOn(https, 'request');
      const end = jest.fn();
      request.mockImplementationOnce(((
        url: URL,
        options: RequestOptions,
        callback: (response: EventEmitter) => void,
      ) => {
        expect(url.host).toBe(host);
        expect(url.pathname).toBe(path);
        expect(options).toMatchObject({
          method: 'POST',
          cert: 'cert fixture',
          key: 'key fixture',
          agent: false,
        });
        const response = Object.assign(new EventEmitter(), { statusCode: 201 });
        end.mockImplementationOnce((body: string) => {
          const { dpsXmlGZipB64 } = JSON.parse(body) as {
            dpsXmlGZipB64: string;
          };
          expect(
            gunzipSync(Buffer.from(dpsXmlGZipB64, 'base64')).toString(),
          ).toBe(xml);
          callback(response);
          response.emit('data', Buffer.from('{"chaveAcesso":"fixture"}'));
          response.emit('end');
        });
        return Object.assign(new EventEmitter(), { end });
      }) as unknown as typeof https.request);
      try {
        await expect(
          sendSignedDps(
            xml,
            {
              cert: 'cert fixture',
              key: 'key fixture',
            },
            environment,
          ),
        ).resolves.toEqual({ status: 201, body: { chaveAcesso: 'fixture' } });
        expect(request).toHaveBeenCalledTimes(1);
      } finally {
        request.mockRestore();
      }
    },
  );
});
