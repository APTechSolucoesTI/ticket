import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { SecretsService } from '../../crypto/secrets.service';
import { SupabaseService } from '../../supabase/supabase.service';
import { readA1Certificate } from './read-a1-certificate';

function normalizeTaxId(value: string | null) {
  return (value ?? '').toUpperCase().replace(/[./\s-]/g, '');
}

@Injectable()
export class NfseCertificatesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly secrets: SecretsService,
  ) {}

  private async operator(tenantId: string, companyId: string) {
    const { data, error } = await this.supabase.client
      .from('operating_companies')
      .select('id, tax_id')
      .eq('id', companyId)
      .eq('tenant_id', tenantId)
      .is('deleted_at', null)
      .maybeSingle();
    if (error)
      throw new InternalServerErrorException(
        'Não foi possível consultar a empresa.',
      );
    if (!data) throw new NotFoundException('Empresa operadora não encontrada.');
    return data;
  }

  async status(tenantId: string, companyId: string) {
    const operator = await this.operator(tenantId, companyId);
    const { data, error } = await this.supabase.client
      .from('operating_company_nfse_certificates')
      .select('certificate_tax_id, expires_at')
      .eq('operating_company_id', companyId)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (error)
      throw new InternalServerErrorException(
        'Não foi possível consultar o certificado.',
      );
    if (!data) return { status: 'ausente', expiresAt: null } as const;
    const status =
      data.certificate_tax_id !== normalizeTaxId(operator.tax_id)
        ? 'cnpj_divergente'
        : Date.parse(data.expires_at) <= Date.now()
          ? 'vencido'
          : 'configurado';
    return { status, expiresAt: data.expires_at };
  }

  async set(
    tenantId: string,
    userId: string,
    companyId: string,
    file: Buffer,
    password: string,
  ) {
    const operator = await this.operator(tenantId, companyId);
    const metadata = readA1Certificate(file, password);
    if (metadata.taxId !== normalizeTaxId(operator.tax_id)) {
      throw new BadRequestException(
        'O CNPJ do certificado deve ser o mesmo da empresa operadora.',
      );
    }
    const encryptedBundle = this.secrets.encrypt(
      JSON.stringify({
        version: 1,
        tenantId,
        companyId,
        taxId: metadata.taxId,
        pfx: file.toString('base64'),
        password,
      }),
    );
    const { error } = await this.supabase.client
      .from('operating_company_nfse_certificates')
      .upsert(
        {
          operating_company_id: companyId,
          tenant_id: tenantId,
          certificate_tax_id: metadata.taxId,
          expires_at: metadata.expiresAt,
          encrypted_bundle: encryptedBundle,
          updated_by: userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'operating_company_id' },
      );

    if (error)
      throw new InternalServerErrorException(
        'Não foi possível salvar o certificado.',
      );
    return { status: 'configurado', expiresAt: metadata.expiresAt } as const;
  }

  async remove(tenantId: string, companyId: string) {
    await this.operator(tenantId, companyId);
    const { error } = await this.supabase.client
      .from('operating_company_nfse_certificates')
      .delete()
      .eq('operating_company_id', companyId)
      .eq('tenant_id', tenantId);
    if (error)
      throw new InternalServerErrorException(
        'Não foi possível excluir o certificado.',
      );
  }
}
