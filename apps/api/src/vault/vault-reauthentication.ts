import {
  ForbiddenException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../auth/supabase-auth.guard';
import { RedisService } from '../queue/redis.service';
import { SupabaseService } from '../supabase/supabase.service';

const reserveAttempt = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local window = tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return 1
`;

function unavailable() {
  return new ServiceUnavailableException(
    'Confirmação temporariamente indisponível.',
  );
}

@Injectable()
export class VaultReauthentication {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly redis: RedisService,
  ) {}

  async confirm(auth: AuthContext, password?: string) {
    const invalidPassword = () =>
      new ForbiddenException('Confirme a senha atual da sua conta.');
    if (!password) throw invalidPassword();

    // Pending attempts reserve capacity across API replicas. Only a verified
    // password releases its reservation early.
    const key = `vault:reauth-attempts:${auth.tenantId}:${auth.userId}`;
    const attempt = randomUUID();
    const reserved = await this.redis.client
      .eval(reserveAttempt, 1, key, 15 * 60 * 1000, 8, attempt)
      .catch(() => {
        throw unavailable();
      });
    if (reserved !== 1) {
      throw new HttpException(
        'Limite de confirmações atingido. Tente novamente mais tarde.',
        429,
      );
    }
    const { data, error } = await this.supabase.client
      .from('profiles')
      .select('password_hash')
      .eq('id', auth.userId)
      .eq('tenant_id', auth.tenantId)
      .eq('is_active', true)
      .eq('session_version', auth.sessionVersion)
      .maybeSingle();
    if (error) throw unavailable();
    if (
      !data?.password_hash ||
      !(await bcrypt.compare(password, data.password_hash).catch(() => false))
    ) {
      throw invalidPassword();
    }
    await this.redis.client.zrem(key, attempt).catch(() => {
      throw unavailable();
    });
  }
}
