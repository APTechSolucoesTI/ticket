import { gzipSync } from 'node:zlib';
import { dispatchMeasurementDps } from './dispatch-measurement-dps';
import { getSefinResource, sendSignedDps } from './sefin-nacional';

jest.mock('./sefin-nacional');

describe('envio de DPS com reserva', () => {
  const dps = { id: 'dps-atual', signedXml: '<DPS />' };
  const credentials = { cert: 'cert fixture', key: 'key fixture' };
  const send = jest.mocked(sendSignedDps);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('não transmite outra DPS para uma competência reservada', async () => {
    const store = {
      reserve: jest
        .fn()
        .mockResolvedValue({ dpsId: 'dps-anterior', created: false }),
      record: jest.fn(),
    };
    await expect(
      dispatchMeasurementDps(store, dps, credentials),
    ).resolves.toEqual({
      dpsId: 'dps-anterior',
      submitted: false,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('mantém a reserva quando a conexão cai depois do envio', async () => {
    send.mockRejectedValueOnce(new Error('timeout'));
    const store = {
      reserve: jest.fn().mockResolvedValue({ dpsId: dps.id, created: true }),
      record: jest.fn().mockResolvedValue(undefined),
    };
    await dispatchMeasurementDps(store, dps, credentials);
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.record).toHaveBeenCalledWith(dps.id, {
      status: 'pendente_consulta',
    });
  });

  it('recupera o XML pela DPS após resposta de autorização sem XML reconhecido', async () => {
    const document = { id: 'DPS' + '1'.repeat(42), signedXml: '<DPS />' };
    const key = '2'.repeat(50);
    const xml = gzipSync(
      `<NFSe Id="${key}"><infDPS Id="${document.id}"><tpAmb>2</tpAmb></infDPS></NFSe>`,
    ).toString('base64');
    send.mockResolvedValueOnce({ status: 201, body: {} });
    const get = jest.mocked(getSefinResource);
    get
      .mockResolvedValueOnce({ status: 200, body: { ChaveAcesso: key } })
      .mockResolvedValueOnce({
        status: 200,
        body: { TipoAmbiente: 2, ChaveAcesso: key, NfseXmlGZipB64: xml },
      });
    const store = {
      reserve: jest
        .fn()
        .mockResolvedValue({ dpsId: document.id, created: true }),
      record: jest.fn().mockResolvedValue(undefined),
    };
    await dispatchMeasurementDps(store, document, credentials);
    expect(send).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenNthCalledWith(
      1,
      'dps/' + document.id.slice(3),
      credentials,
      'homologacao',
    );
    expect(store.record).toHaveBeenCalledWith(document.id, {
      status: 'autorizada',
      chave: key,
      xmlGzipBase64: xml,
    });
  });

  it('jamais registra em produção um XML autorizado em homologação', async () => {
    const document = { id: 'DPS' + '1'.repeat(42), signedXml: '<DPS />' };
    const key = '2'.repeat(50);
    const body = {
      tipoAmbiente: 2,
      chaveAcesso: key,
      nfseXmlGZipB64: gzipSync(
        `<NFSe Id="${key}"><infDPS Id="${document.id}"><tpAmb>2</tpAmb></infDPS></NFSe>`,
      ).toString('base64'),
    };
    send.mockResolvedValueOnce({ status: 201, body });
    jest
      .mocked(getSefinResource)
      .mockResolvedValueOnce({ status: 404, body: {} });
    const store = {
      reserve: jest
        .fn()
        .mockResolvedValue({ dpsId: document.id, created: true }),
      record: jest.fn().mockResolvedValue(undefined),
    };
    await dispatchMeasurementDps(store, document, credentials, 'producao');
    expect(send).toHaveBeenCalledWith(
      document.signedXml,
      credentials,
      'producao',
    );
    expect(store.record).toHaveBeenCalledWith(document.id, {
      status: 'pendente_consulta',
    });
  });
});
