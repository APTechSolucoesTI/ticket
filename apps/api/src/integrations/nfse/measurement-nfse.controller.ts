import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { RequirePermission } from '../../auth/require-permission.decorator';
import type { AuthenticatedRequest } from '../../auth/supabase-auth.guard';
import { SecretsService } from '../../crypto/secrets.service';
import { SupabaseService } from '../../supabase/supabase.service';
import { dispatchMeasurementDps } from './dispatch-measurement-dps';
import { buildMeasurementDps, fiscalTimestamp } from './measurement-dps';
import { readA1Certificate } from './read-a1-certificate';
import { openDpsSigningCredentials, signDps } from './sign-dps';

const settings = z.strictObject({
  confirmProduction: z.boolean().default(false),
  issuerMunicipality: z.string().regex(/^\d{7}$/),
  approximateRate: z
    .string()
    .regex(/^\d{1,3}\.\d{2}$/)
    .refine((rate) => Number(rate) <= 100),
  confirmSimpleNational: z.literal(true),
  confirmNoPisCofinsWithholding: z.literal(true),
  omitMunicipalTaxCode: z.boolean().default(false),
});
const environments = z.enum(['producao', 'homologacao']);
const emissionSchema = z.object({
  status: z.enum(['reservada', 'autorizada', 'rejeitada', 'pendente_consulta']),
  dpsId: z.string(),
  chave: z.string().nullable(),
  xmlGzipBase64: z.string().nullable(),
});
const certificateBundle = z.object({
  tenantId: z.string(),
  companyId: z.string(),
  pfx: z.string(),
  password: z.string(),
});
const reservationSchema = z.object({
  reservada_agora: z.boolean(),
  dps_id: z.string(),
  status: z.string(),
  chave_acesso: z.string().nullable(),
});

@Controller('measurements')
export class MeasurementNfseController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly secrets: SecretsService,
  ) {}

  @Get(':id/nfse/:environment')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('contratos', 'view')
  async status(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('environment') environment: string,
    @Req() { auth }: AuthenticatedRequest,
  ) {
    const emission = await this.readEmission(
      auth.tenantId,
      id,
      environment,
      false,
    );
    return emission
      ? {
          status: emission.status,
          dpsId: emission.dpsId,
          chave: emission.chave,
        }
      : null;
  }

  @Get(':id/nfse/:environment/xml')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('contratos', 'view')
  async xml(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('environment') environment: string,
    @Req() { auth }: AuthenticatedRequest,
  ) {
    const emission = await this.readEmission(
      auth.tenantId,
      id,
      environment,
      true,
    );
    if (
      emission?.status !== 'autorizada' ||
      !emission.chave ||
      !emission.xmlGzipBase64
    ) {
      throw new NotFoundException('XML autorizado indisponível.');
    }
    const xml = gunzipSync(Buffer.from(emission.xmlGzipBase64, 'base64'), {
      maxOutputLength: 4 * 1024 * 1024,
    }).toString('utf8');
    return { chave: emission.chave, xml };
  }

  private async readEmission(
    tenantId: string,
    measurementId: string,
    mode: string,
    includeXml: boolean,
  ) {
    const environment = environments.safeParse(mode);
    if (!environment.success) throw new NotFoundException();
    const { data, error } = await this.supabase.client.rpc(
      'consultar_emissao_nfse',
      {
        p_tenant_id: tenantId,
        p_medicao_id: measurementId,
        p_ambiente: environment.data,
        p_incluir_xml: includeXml,
      },
    );
    const parsed = emissionSchema.nullable().safeParse(data);
    if (error || !parsed.success)
      throw new ServiceUnavailableException(
        'Não foi possível consultar a emissão.',
      );
    return parsed.data;
  }

  @Post(':id/nfse/:environment')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('contratos', 'edit')
  async issue(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() { auth }: AuthenticatedRequest,
    @Body() body: unknown,
    @Param('environment') mode: string,
  ) {
    const parsedEnvironment = environments.safeParse(mode);
    if (!parsedEnvironment.success) throw new NotFoundException();
    const environment = parsedEnvironment.data;
    const configuration = settings.safeParse(body);
    if (!configuration.success)
      throw new BadRequestException(
        'Confira as informações fiscais da emissão.',
      );
    if (
      environment === 'producao' &&
      (!configuration.data.confirmProduction ||
        configuration.data.omitMunicipalTaxCode)
    ) {
      throw new BadRequestException(
        'Confirme a emissão fiscal em produção com a configuração municipal do contrato.',
      );
    }
    const { client } = this.supabase;
    const existing = await this.readEmission(
      auth.tenantId,
      id,
      environment,
      false,
    );
    if (existing?.status === 'autorizada') {
      return {
        dpsId: existing.dpsId,
        submitted: false,
        result: { status: 'autorizada', chave: existing.chave },
      };
    }
    const { data: measurement, error: measurementError } = await client
      .from('medicoes_contrato')
      .select('*')
      .eq('id', id)
      .eq('tenant_id', auth.tenantId)
      .is('deleted_at', null)
      .maybeSingle();
    if (measurementError || !measurement || measurement.status !== 'aprovada') {
      throw new BadRequestException('A medição precisa estar aprovada.');
    }
    const { data: contract, error: contractError } = await client
      .from('contracts')
      .select('*')
      .eq('id', measurement.contrato_id)
      .eq('tenant_id', auth.tenantId)
      .maybeSingle();
    if (
      contractError ||
      !contract?.operating_company_id ||
      contract.billing_type !== 'service_invoice' ||
      contract.nfse_iss_taxation !== '1' ||
      contract.nfse_iss_withholding !== '1' ||
      contract.nfse_service_country_code
    ) {
      throw new BadRequestException(
        'A emissão exige serviço nacional tributável, sem retenção de ISSQN e com empresa operadora.',
      );
    }
    const parameters = z
      .object({
        issSuspension: z.string().optional(),
        municipalBenefit: z.string().optional(),
        ibsCbsCst: z.string().optional(),
        ibsCbsClassification: z.string().optional(),
        issRate: z.string().optional(),
        pisCofinsWithholding: z.string().optional(),
        pisCofinsCst: z.string().optional(),
      })
      .parse(contract.nfse_tax_parameters ?? {});
    if (
      parameters.issSuspension ||
      parameters.municipalBenefit ||
      parameters.ibsCbsCst ||
      parameters.ibsCbsClassification
    ) {
      throw new BadRequestException(
        'A configuração fiscal requer grupos adicionais na DPS.',
      );
    }
    if (
      environment === 'producao' &&
      ((parameters.pisCofinsWithholding &&
        !['0', '2'].includes(parameters.pisCofinsWithholding)) ||
        (parameters.pisCofinsCst && parameters.pisCofinsCst !== '00') ||
        parameters.issRate)
    ) {
      throw new BadRequestException(
        'Revise os dados fiscais do contrato. A emissão atual atende ME/EPP do Simples Nacional sem retenções federais e sem alíquota de ISSQN informada na DPS.',
      );
    }

    const [operator, customer, stored] = await Promise.all([
      client
        .from('operating_companies')
        .select('tax_id,municipal_registration')
        .eq('id', contract.operating_company_id)
        .eq('tenant_id', auth.tenantId)
        .eq('is_active', true)
        .is('deleted_at', null)
        .maybeSingle(),
      client
        .from('companies')
        .select('cnpj,name')
        .eq('id', contract.company_id)
        .eq('tenant_id', auth.tenantId)
        .maybeSingle(),
      client
        .from('operating_company_nfse_certificates')
        .select('encrypted_bundle')
        .eq('tenant_id', auth.tenantId)
        .eq('operating_company_id', contract.operating_company_id)
        .maybeSingle(),
    ]);
    if (
      !operator.data?.tax_id ||
      !customer.data?.cnpj ||
      !stored.data?.encrypted_bundle
    ) {
      throw new BadRequestException(
        'Confira a empresa operadora, o tomador e o certificado A1.',
      );
    }

    const issuerCnpj = operator.data.tax_id
      .toUpperCase()
      .replace(/[^0-9A-Z]/g, '');
    const customerDocument = customer.data.cnpj
      .toUpperCase()
      .replace(/[^0-9A-Z]/g, '');
    const amount = Number(measurement.valor_total).toFixed(2);
    const [year, month] = measurement.competencia.split('-');
    const description = contract.nfse_service_description ?? '';
    const replacements: Record<string, string> = {
      COMPETENCIA: month + '/' + year,
      VENCIMENTO: measurement.data_vencimento.split('-').reverse().join('/'),
      VALOR_MEDICAO: new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
      }).format(Number(amount)),
      QTDE_VINCULADA: '',
    };
    if (
      measurement.modelo_cobranca === 'per_equipment' &&
      description.includes('{QTDE_VINCULADA}')
    ) {
      const { count, error } = await client
        .from('medicao_itens')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', auth.tenantId)
        .eq('medicao_id', measurement.id)
        .eq('tipo_item', 'equipamento');
      if (error || count === null) {
        throw new ServiceUnavailableException(
          'Não foi possível consultar a quantidade de equipamentos da medição.',
        );
      }
      replacements.QTDE_VINCULADA = String(count);
    }
    let signedXml: string;
    let dpsId: string;
    let credentials: ReturnType<typeof openDpsSigningCredentials>;
    const retryId = existing?.status === 'rejeitada' ? existing.dpsId : null;
    try {
      const dps = buildMeasurementDps({
        environment: environment === 'producao' ? '1' : '2',
        issuedAt: fiscalTimestamp(Date.now() - 15_000),
        competence: measurement.competencia,
        series: retryId ? String(Number(retryId.slice(-20, -15))) : '100',
        number: retryId
          ? retryId.slice(-15).replace(/^0+/, '')
          : String(randomInt(1_000_000_000_000, 99_999_999_999_999)),
        issuerMunicipality: configuration.data.issuerMunicipality,
        serviceMunicipality: contract.nfse_service_municipality_code ?? '',
        issuerCnpj,
        customerDocument,
        customerName: customer.data.name,
        nationalTaxCode: contract.nfse_national_tax_code ?? '',
        municipalTaxCode: configuration.data.omitMunicipalTaxCode
          ? undefined
          : contract.nfse_municipal_tax_code || undefined,
        nbs: contract.nfse_nbs_code || undefined,
        description: description.replace(
          /\{(COMPETENCIA|VENCIMENTO|VALOR_MEDICAO|QTDE_VINCULADA)\}/g,
          (_, name: string) => replacements[name],
        ),
        amount,
        simplesRegime: '3',
        simplesAssessment: '1',
        specialRegime: '0',
        simplesApproximateTax: configuration.data.approximateRate,
        issWithholding: '1',
      });
      dpsId = dps.id;
      if (retryId && retryId !== dpsId)
        throw new Error('Divergência no identificador da DPS.');
      const bundle = certificateBundle.parse(
        JSON.parse(this.secrets.decrypt(stored.data.encrypted_bundle)),
      );
      if (
        bundle.tenantId !== auth.tenantId ||
        bundle.companyId !== contract.operating_company_id
      )
        throw new Error();
      const file = Buffer.from(bundle.pfx, 'base64');
      try {
        if (readA1Certificate(file, bundle.password).taxId !== issuerCnpj)
          throw new Error();
        credentials = openDpsSigningCredentials(file, bundle.password);
        signedXml = signDps(dps.xml, credentials);
      } finally {
        file.fill(0);
      }
    } catch {
      throw new BadRequestException(
        'Os dados fiscais ou o certificado A1 não permitem gerar e assinar a DPS.',
      );
    }

    const dispatched = await dispatchMeasurementDps(
      {
        reserve: async (dpsId) => {
          const { data, error } = await client.rpc('reservar_emissao_nfse', {
            p_dps_id: dpsId,
            p_ambiente: environment,
            p_medicao_id: id,
            p_tenant_id: auth.tenantId,
            p_usuario_id: auth.userId,
          });
          const row = reservationSchema.safeParse(data);
          if (error || !row.success)
            throw new ServiceUnavailableException(
              'Não foi possível reservar a emissão.',
            );
          return {
            dpsId: row.data.dps_id,
            created: row.data.reservada_agora,
            authorizedKey:
              row.data.status === 'autorizada'
                ? (row.data.chave_acesso ?? undefined)
                : undefined,
          };
        },
        record: async (dpsId, result) => {
          const authorized = result.status === 'autorizada' ? result : null;
          const { data, error } = await client.rpc('registrar_retorno_nfse', {
            p_dps_id: dpsId,
            p_ambiente: environment,
            p_tenant_id: auth.tenantId,
            p_status: result.status,
            p_chave_acesso: authorized?.chave ?? null,
            p_xml_gzip_base64: authorized?.xmlGzipBase64 ?? null,
          });
          if (error || !data)
            throw new ServiceUnavailableException(
              'A emissão deve ser consultada pela DPS reservada.',
            );
        },
      },
      { id: dpsId, signedXml },
      { cert: credentials.chain, key: credentials.key },
      environment,
    );
    return {
      dpsId: dispatched.dpsId,
      submitted: dispatched.submitted,
      result:
        'result' in dispatched && dispatched.result
          ? {
              status: dispatched.result.status,
              chave:
                dispatched.result.status === 'autorizada'
                  ? dispatched.result.chave
                  : null,
              message:
                dispatched.result.status === 'rejeitada'
                  ? dispatched.result.message
                  : null,
            }
          : null,
    };
  }
}
