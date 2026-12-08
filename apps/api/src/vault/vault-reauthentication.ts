import {
  ForbiddenException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import type { AuthContext } from '../auth/supabase-auth.guard';
import { RedisService } from '../queue/redis.service';
import { SupabaseService } from '../supabase/supabase.service';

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

    const limit = await this.redis
      .checkRateLimit(
        `vault:reauth:${auth.tenantId}:${auth.userId}`,
        8,
        15 * 60,
      )
      .catch(() => {
        throw new ServiceUnavailableException(
          'Confirmação temporariamente indisponível.',
        );
      });
    if (!limit.allowed) {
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
    if (error)
      throw new ServiceUnavailableException(
        'Confirmação temporariamente indisponível.',
      );
    if (
      !data?.password_hash ||
      !(await bcrypt.compare(password, data.password_hash).catch(() => false))
    ) {
      throw invalidPassword();
    }
  }
}
