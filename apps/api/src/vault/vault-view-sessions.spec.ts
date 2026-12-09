import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuthContext } from '../auth/supabase-auth.guard';
import type { RedisService } from '../queue/redis.service';
import { VaultViewSessions } from './vault-view-sessions';

const auth: AuthContext = {
  userId: 'viewer',
  tenantId: 'tenant',
  sessionVersion: 4,
  name: 'Operador',
  email: 'viewer@example.test',
  roles: [],
  permissions: [],
};
const authorization = 'Bearer synthetic-session';

function fixture() {
  jest.useFakeTimers();
  const active = new Map<string, { value: string; expiration: number }>();
  const redis = {
    setIfNotExists: jest.fn((key: string, ttl: number, value: string) => {
      active.set(key, { value, expiration: Date.now() + ttl * 1000 });
      return Promise.resolve(true);
    }),
    client: {
      get: jest.fn((key: string) => {
        const stored = active.get(key);
        return Promise.resolve(
          stored && Date.now() < stored.expiration ? stored.value : null,
        );
      }),
      del: jest.fn((key: string) =>
        Promise.resolve(active.delete(key) ? 1 : 0),
      ),
    },
  };
  return {
    redis,
    views: new VaultViewSessions(redis as unknown as RedisService),
  };
}

afterEach(() => jest.useRealTimers());

it('limits the view to one account, authenticated session, credential, version and ticket', async () => {
  const { views } = fixture();
  const { viewToken, expiresIn } = await views.create(
    auth,
    authorization,
    'entry',
    1,
    'ticket',
  );
  expect(expiresIn).toBe(300);
  const input = {
    viewToken,
    version: 1,
    ticketId: 'ticket',
    field: 'secret',
  } as const;
  await expect(
    views.assertActive(auth, authorization, 'entry', input),
  ).resolves.toBeUndefined();
  for (const invalid of [
    views.assertActive(
      { ...auth, userId: 'other' },
      authorization,
      'entry',
      input,
    ),
    views.assertActive(
      { ...auth, tenantId: 'other' },
      authorization,
      'entry',
      input,
    ),
    views.assertActive(
      { ...auth, sessionVersion: 5 },
      authorization,
      'entry',
      input,
    ),
    views.assertActive(auth, 'Bearer different-session', 'entry', input),
    views.assertActive(auth, authorization, 'other', input),
    views.assertActive(auth, authorization, 'entry', { ...input, version: 2 }),
    views.assertActive(auth, authorization, 'entry', {
      ...input,
      ticketId: undefined,
    }),
  ])
    await expect(invalid).rejects.toBeInstanceOf(ForbiddenException);
  jest.advanceTimersByTime(300_000);
  await expect(
    views.assertActive(auth, authorization, 'entry', input),
  ).rejects.toBeInstanceOf(ForbiddenException);
});

it('revokes only its own view and fails closed on a storage error', async () => {
  const { views, redis } = fixture();
  const { viewToken } = await views.create(auth, authorization, 'entry', 1);
  const input = { viewToken, version: 1, field: 'notes' } as const;
  await views.close(auth, 'Bearer different-session', 'entry', viewToken);
  await expect(
    views.assertActive(auth, authorization, 'entry', input),
  ).resolves.toBeUndefined();
  await views.close(auth, authorization, 'entry', viewToken);
  await expect(
    views.assertActive(auth, authorization, 'entry', input),
  ).rejects.toBeInstanceOf(ForbiddenException);
  redis.client.get.mockRejectedValueOnce(new Error('request failed'));
  await expect(
    views.assertActive(auth, authorization, 'entry', input),
  ).rejects.toBeInstanceOf(ServiceUnavailableException);
});
