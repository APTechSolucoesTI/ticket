import type { AuthenticatedRequest } from '../../auth/supabase-auth.guard';
import type { SecretsService } from '../../crypto/secrets.service';
import type { SupabaseService } from '../../supabase/supabase.service';
import * as measurementDps from './measurement-dps';
import { MeasurementNfseController } from './measurement-nfse.controller';

const request = {
  auth: { tenantId: 'tenant', userId: 'operator' },
} as AuthenticatedRequest;
const settings = {
  issuerMunicipality: '3501608',
  approximateRate: '10.40',
  confirmSimpleNational: true,
  confirmNoPisCofinsWithholding: true,
};

function setup(
  model: string,
  count: number | null = 3,
  template = 'Equipamentos {QTDE_VINCULADA}',
) {
  const rows: Record<string, object> = {
    medicoes_contrato: {
      id: 'measurement',
      status: 'aprovada',
      contrato_id: 'contract',
      modelo_cobranca: model,
      competencia: '2026-12-01',
      data_vencimento: '2027-01-10',
      valor_total: 150,
    },
    contracts: {
      billing_type: 'service_invoice',
      operating_company_id: 'issuer',
      company_id: 'customer',
      nfse_iss_taxation: '1',
      nfse_iss_withholding: '1',
      nfse_service_description: template,
    },
    operating_companies: { tax_id: '12345678000199' },
    companies: { cnpj: '98765432000199', name: 'Cliente' },
    operating_company_nfse_certificates: { encrypted_bundle: 'fixture' },
  };
  const items = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn(),
  };
  items.eq
    .mockReturnValueOnce(items)
    .mockReturnValueOnce(items)
    .mockResolvedValueOnce({ count, error: null });
  const from = jest.fn((table: string) => {
    if (table === 'medicao_itens') return items;
    return {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      is: jest.fn().mockReturnThis(),
      maybeSingle: jest
        .fn()
        .mockResolvedValue({ data: rows[table], error: null }),
    };
  });
  const controller = new MeasurementNfseController(
    {
      client: {
        from,
        rpc: jest.fn().mockResolvedValue({ data: null, error: null }),
      },
    } as unknown as SupabaseService,
    {} as SecretsService,
  );
  const build = jest
    .spyOn(measurementDps, 'buildMeasurementDps')
    .mockImplementation(() => {
      throw new Error('Stop at the DPS payload without signing or submitting.');
    });
  return {
    issue: () =>
      controller.issue('measurement', request, settings, 'homologacao'),
    from,
    items,
    build,
  };
}

afterEach(() => jest.restoreAllMocks());

it.each([3, 0])(
  'sends %i equipment items from the approved measurement in the DPS description',
  async (count) => {
    const { issue, items, build } = setup('per_equipment', count);
    await expect(issue()).rejects.toMatchObject({ status: 400 });
    expect(items.select).toHaveBeenCalledWith('id', {
      count: 'exact',
      head: true,
    });
    expect(items.eq.mock.calls).toEqual([
      ['tenant_id', 'tenant'],
      ['medicao_id', 'measurement'],
      ['tipo_item', 'equipamento'],
    ]);
    expect(build).toHaveBeenCalledWith(
      expect.objectContaining({ description: `Equipamentos ${count}` }),
    );
  },
);

it.each([
  ['per_service', 'Equipamentos {QTDE_VINCULADA}', 'Equipamentos '],
  ['per_equipment', 'Competência {COMPETENCIA}', 'Competência 12/2026'],
])(
  'skips the cost of counting when the model or the template does not require it',
  async (model, template, description) => {
    const { issue, from, build } = setup(model, 3, template);
    await expect(issue()).rejects.toMatchObject({ status: 400 });
    expect(from).not.toHaveBeenCalledWith('medicao_itens');
    expect(build).toHaveBeenCalledWith(
      expect.objectContaining({ description }),
    );
  },
);

it('fails before preparing an invoice if the equipment count cannot be retrieved', async () => {
  const { issue, build } = setup('per_equipment', null);
  await expect(issue()).rejects.toMatchObject({ status: 503 });
  expect(build).not.toHaveBeenCalled();
});
