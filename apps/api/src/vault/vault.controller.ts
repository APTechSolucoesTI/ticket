import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { AuthenticatedRequest } from '../auth/supabase-auth.guard';
import { UploadCapacityGuard } from '../files/files.controller';
import {
  attachmentReadInput,
  auditInput,
  closeInput,
  createInput,
  detachInput,
  editInput,
  entryListInput,
  identifier,
  openInput,
  optionsInput,
  parseVault,
  readInput,
  transferInput,
  vaultAttachmentLimit,
  vaultAttachmentMaxBytes,
  writeInput,
} from './vault-inputs';
import { VaultService } from './vault.service';

const vaultFiles = FilesInterceptor('files', vaultAttachmentLimit, {
  limits: {
    fileSize: vaultAttachmentMaxBytes + 1,
    files: vaultAttachmentLimit,
    fields: 1,
    fieldSize: 128 * 1024,
    parts: vaultAttachmentLimit + 2,
  },
});

function multipartPayload(body: { payload?: unknown } | undefined): unknown {
  if (typeof body?.payload === 'string') {
    try {
      return JSON.parse(body.payload) as unknown;
    } catch {
      // Return a generic message without any part of the user's draft.
    }
  }
  throw new BadRequestException('Dados inválidos para anexar arquivos.');
}

@Controller('vault')
export class VaultController {
  constructor(private readonly vault: VaultService) {}

  @Get('entries')
  list(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    return this.vault.list(request.auth, parseVault(entryListInput, query));
  }

  @Post('entries/:id/open')
  @HttpCode(200)
  open(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.vault.open(
      request.auth,
      parseVault(identifier, id),
      parseVault(openInput, body),
      request.headers.authorization ?? '',
    );
  }

  @Post('entries/:id/close')
  @HttpCode(204)
  close(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.vault.close(
      request.auth,
      parseVault(identifier, id),
      parseVault(closeInput, body).viewToken,
      request.headers.authorization ?? '',
    );
  }

  @Get('options')
  options(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    return this.vault.options(request.auth, parseVault(optionsInput, query));
  }

  @Get('audit')
  audit(@Req() request: AuthenticatedRequest, @Query() query: unknown) {
    return this.vault.audit(request.auth, parseVault(auditInput, query));
  }

  @Post('entries')
  create(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    return this.vault.create(request.auth, parseVault(createInput, body));
  }

  @Post('entries/with-attachments')
  @UseGuards(UploadCapacityGuard)
  @UseInterceptors(vaultFiles)
  createWithAttachments(
    @Req() request: AuthenticatedRequest,
    @Body() body: { payload?: unknown },
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    return this.vault.create(
      request.auth,
      parseVault(createInput, multipartPayload(body)),
      files,
    );
  }

  @Patch('entries/:id')
  @HttpCode(204)
  edit(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.vault.edit(
      request.auth,
      parseVault(identifier, id),
      parseVault(editInput, body),
    );
  }

  @Patch('entries/:id/with-attachments')
  @HttpCode(204)
  @UseGuards(UploadCapacityGuard)
  @UseInterceptors(vaultFiles)
  editWithAttachments(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { payload?: unknown },
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    return this.vault.edit(
      request.auth,
      parseVault(identifier, id),
      parseVault(editInput, multipartPayload(body)),
      files,
    );
  }

  @Post('entries/:id/attachments/:attachmentId/download')
  @HttpCode(200)
  async downloadAttachment(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Body() body: unknown,
  ) {
    const file = await this.vault.downloadAttachment(
      request.auth,
      parseVault(identifier, id),
      parseVault(identifier, attachmentId),
      parseVault(attachmentReadInput, body),
      request.headers.authorization ?? '',
    );
    return new StreamableFile(file, {
      type: 'application/octet-stream',
      disposition: 'attachment',
      length: file.length,
    });
  }

  @Delete('entries/:id')
  @HttpCode(204)
  delete(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.vault.write(
      request.auth,
      parseVault(identifier, id),
      parseVault(writeInput, query),
      'delete',
    );
  }

  @Post('entries/:id/detach')
  @HttpCode(204)
  detach(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.vault.write(
      request.auth,
      parseVault(identifier, id),
      parseVault(detachInput, body),
      'detach',
    );
  }

  @Post('entries/:id/transfer')
  @HttpCode(204)
  transfer(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.vault.transfer(
      request.auth,
      parseVault(identifier, id),
      parseVault(transferInput, body),
    );
  }

  @Post('entries/:id/reveal')
  @HttpCode(200)
  reveal(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.vault.disclose(
      request.auth,
      parseVault(identifier, id),
      parseVault(readInput, body),
      'reveal',
      request.headers.authorization ?? '',
    );
  }

  @Post('entries/:id/copy')
  @HttpCode(200)
  copy(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.vault.disclose(
      request.auth,
      parseVault(identifier, id),
      parseVault(readInput, body),
      'copy',
      request.headers.authorization ?? '',
    );
  }
}
