import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/supabase-auth.guard';
import {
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
  writeInput,
} from './vault-inputs';
import { VaultService } from './vault.service';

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
