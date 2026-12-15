import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../../auth/require-permission.decorator';
import type { AuthenticatedRequest } from '../../auth/supabase-auth.guard';
import { NfseCertificatesService } from './nfse-certificates.service';

const maxFileBytes = 64 * 1024;
const uploadSchema = z.strictObject({
  file: z
    .string()
    .min(4)
    .max(Math.ceil(maxFileBytes / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  password: z.string().min(1).max(256),
});

@Controller('operating-companies/:companyId/nfse-certificate')
export class NfseCertificatesController {
  constructor(private readonly certificates: NfseCertificatesService) {}

  @Get()
  @RequirePermission('empresa_operadora', 'view')
  status(
    @Req() { auth }: AuthenticatedRequest,
    @Param('companyId', ParseUUIDPipe) companyId: string,
  ) {
    return this.certificates.status(auth.tenantId, companyId);
  }

  @Post()
  @HttpCode(200)
  @RequirePermission('empresa_operadora', 'edit')
  set(
    @Req() { auth }: AuthenticatedRequest,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() body: unknown,
  ) {
    const input = uploadSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException(
        'Informe um certificado A1 de até 64 KB e a senha.',
      );
    }
    const file = Buffer.from(input.data.file, 'base64');
    if (
      file.length > maxFileBytes ||
      file.toString('base64') !== input.data.file
    ) {
      file.fill(0);
      throw new BadRequestException(
        'Arquivo de certificado inválido ou maior que 64 KB.',
      );
    }
    return this.certificates
      .set(auth.tenantId, auth.userId, companyId, file, input.data.password)
      .finally(() => file.fill(0));
  }

  @Delete()
  @HttpCode(204)
  @RequirePermission('empresa_operadora', 'edit')
  remove(
    @Req() { auth }: AuthenticatedRequest,
    @Param('companyId', ParseUUIDPipe) companyId: string,
  ) {
    return this.certificates.remove(auth.tenantId, companyId);
  }
}
