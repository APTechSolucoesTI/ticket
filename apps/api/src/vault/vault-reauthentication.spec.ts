import bcrypt from 'bcryptjs';
import type { AuthContext } from '../auth/supabase-auth.guard';
import type { RedisService } from '../queue/redis.service';
import type { SupabaseService } from '../supabase/supabase.service';
import { VaultReauthentication } from './vault-reauthentication';

const context: AuthContext = {
  userId: 'profile',
  tenantId: 'tenant',
  sessionVersion: 0,
  email: 'test@example.invalid',
  name: 'Test',
  permissions: [],
  roles: [],
};

function fixture(allowed: boolean) {
  const profiles = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: { password_hash: bcrypt.hashSync('synthetic', 4) },
    }),
  };
  const db = { client: { from: jest.fn().mockReturnValue(profiles) } };
  const redis = { checkRateLimit: jest.fn().mockResolvedValue({ allowed }) };
  const service = new VaultReauthentication(
    db as unknown as SupabaseService,
    redis as unknown as RedisService,
  );
  return { service, redis, db, profiles };
}

describe('vault account confirmation', () => {
  it('uses the existing active profile and bcrypt hash in the current tenant', async () => {
    const { service, redis, profiles } = fixture(true);
    await expect(
      service.confirm(context, 'synthetic'),
    ).resolves.toBeUndefined();
    expect(redis.checkRateLimit).toHaveBeenCalledWith(
      'vault:reauth:tenant:profile',
      8,
      900,
    );
    expect(profiles.eq.mock.calls).toEqual([
      ['id', 'profile'],
      ['tenant_id', 'tenant'],
      ['is_active', true],
      ['session_version', 0],
    ]);
    await expect(service.confirm(context, 'invalid')).rejects.toMatchObject({
      status: 403,
    });
  });

  it('rejects further attempts before reading the profile when limited', async () => {
    const { service, db } = fixture(false);
    await expect(service.confirm(context, 'synthetic')).rejects.toMatchObject({
      status: 429,
    });
    expect(db.client.from).not.toHaveBeenCalled();
  });
});
