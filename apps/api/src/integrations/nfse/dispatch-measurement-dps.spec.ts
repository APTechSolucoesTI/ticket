import { dispatchMeasurementDps } from './dispatch-measurement-dps';
import { sendSignedDpsToHomologacao } from './sefin-homologacao';

jest.mock('./sefin-homologacao');

describe('envio de DPS com reserva', () => {
  const dps = { id: 'dps-atual', signedXml: '<DPS />' };
  const credentials = { cert: 'cert fixture', key: 'key fixture' };
  const send = jest.mocked(sendSignedDpsToHomologacao);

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
});
