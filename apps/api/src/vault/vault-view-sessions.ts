import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { AuthContext } from '../auth/supabase-auth.guard';
import { RedisService } from '../queue/redis.service';
import type { AttachmentReadInput } from './vault-inputs';

const expiresIn = 5 * 60;

function sessionKey(
  auth: AuthContext,
  authorization: string,
  entryId: string,
  viewToken: string,
) {
  const binding = JSON.stringify([
    auth.tenantId,
    auth.userId,
    auth.sessionVersion,
    authorization,
    entryId,
    viewToken,
  ]);
  return `vault:view:${createHash('sha256').update(binding).digest('hex')}`;
}

function scope(version: number, ticketId: string | undefined) {
  return JSON.stringify([version, ticketId ?? null]);
}

function unavailable() {
  return new ServiceUnavailableException(
    'Visualização temporariamente indisponível.',
  );
}

@Injectable()
export class VaultViewSessions {
  constructor(private readonly redis: RedisService) {}

  async create(
    auth: AuthContext,
    authorization: string,
    entryId: string,
    version: number,
    ticketId?: string,
  ) {
    const viewToken = randomBytes(32).toString('base64url');
    const key = sessionKey(auth, authorization, entryId, viewToken);
    const saved = await this.redis
      .setIfNotExists(key, expiresIn, scope(version, ticketId))
      .catch(() => {
        throw unavailable();
      });
    if (!saved) throw unavailable();
    return { viewToken, expiresIn };
  }

  async assertActive(
    auth: AuthContext,
    authorization: string,
    entryId: string,
    input: AttachmentReadInput,
  ) {
    const saved = await this.redis.client
      .get(sessionKey(auth, authorization, entryId, input.viewToken))
      .catch(() => {
        throw unavailable();
      });
    if (saved !== scope(input.version, input.ticketId)) {
      throw new ForbiddenException(
        'Sessão de visualização expirada. Confirme sua senha novamente.',
      );
    }
  }

  async close(
    auth: AuthContext,
    authorization: string,
    entryId: string,
    viewToken: string,
  ) {
    await this.redis.client
      .del(sessionKey(auth, authorization, entryId, viewToken))
      .catch(() => {
        throw unavailable();
      });
  }
}
