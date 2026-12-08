import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuthContext } from '../auth/supabase-auth.guard';
import { VaultCryptography } from './vault-cryptography';
import type { VaultStore } from './vault-store';
import { VaultService } from './vault.service';
import type { VaultReauthentication } from './vault-reauthentication';

const auth: AuthContext = {
  userId: 'operator',
  tenantId: 'tenant',
  sessionVersion: 0,
  name: 'Operador',
  email: 'operador@example.invalid',
  roles: [],
  permissions: [
    { module: 'cofre_senhas', action: 'view' },
    { module: 'cofre_senhas', action: 'reveal' },
    { module: 'clientes', action: 'view' },
  ],
};
const entry = {
  id: 'entry',
  company_id: 'client',
  equipment_id: null,
  has_secret: true,
  has_login: false,
  has_notes: false,
  version: 1,
};
const input = {
  version: 1,
  currentPassword: 'conta',
  field: 'secret',
} as const;

function fixture() {
  const crypto = new VaultCryptography(
    'k',
    JSON.stringify({ k: '10'.repeat(32) }),
  );
  const ciphertext = crypto.encrypt('segredo', {
    tenantId: auth.tenantId,
    companyId: entry.company_id,
    entryId: entry.id,
    field: 'secret',
  });
  const store = {
    getEntry: jest.fn().mockResolvedValue(entry),
    getCiphertexts: jest
      .fn()
      .mockResolvedValue({ secret_ciphertext: ciphertext }),
    apply: jest.fn().mockResolvedValue(undefined),
    deny: jest.fn().mockResolvedValue(undefined),
    resolveScope: jest.fn().mockResolvedValue({ companyId: entry.company_id }),
  };
  const reauth = { confirm: jest.fn().mockResolvedValue(undefined) };
  const service = new VaultService(
    store as unknown as VaultStore,
    crypto,
    reauth as unknown as VaultReauthentication,
  );
  return { store, reauth, service };
}

describe('credential disclosure', () => {
  it('confirms the account and returns content after the versioned audit', async () => {
    const { service, store, reauth } = fixture();
    await expect(
      service.disclose(auth, entry.id, input, 'copy'),
    ).resolves.toEqual({ value: 'segredo' });
    expect(reauth.confirm).toHaveBeenCalledWith(auth, 'conta');
    expect(store.apply).toHaveBeenCalledWith(
      auth,
      'copy',
      entry.id,
      1,
      { field: 'secret' },
      undefined,
    );
  });

  it('audits a denied request and reads no envelope for inadequate permissions', async () => {
    const { service, store, reauth } = fixture();
    const denied = {
      ...auth,
      permissions: [{ module: 'cofre_senhas', action: 'view' }],
    };
    await expect(
      service.disclose(denied, entry.id, input, 'reveal'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.deny).toHaveBeenCalledWith(denied, 'reveal', {});
    expect(store.getCiphertexts).not.toHaveBeenCalled();
    expect(reauth.confirm).not.toHaveBeenCalled();
  });

  it('returns no value when the audited version changes', async () => {
    const { service, store } = fixture();
    store.apply.mockRejectedValue(new ConflictException('Registro alterado.'));
    await expect(
      service.disclose(auth, entry.id, input, 'reveal'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('fails closed when the audit write is unavailable', async () => {
    const { service, store } = fixture();
    store.apply.mockRejectedValue(new ServiceUnavailableException());
    await expect(
      service.disclose(auth, entry.id, input, 'reveal'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('rejects an unrelated ticket before reauthenticating or reading an envelope', async () => {
    const { service, store, reauth } = fixture();
    store.resolveScope.mockRejectedValue(new ForbiddenException());
    await expect(
      service.disclose(
        auth,
        entry.id,
        { ...input, ticketId: 'mismatch' },
        'reveal',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.resolveScope).toHaveBeenCalledWith(auth, {
      companyId: 'client',
      ticketId: 'mismatch',
    });
    expect(store.deny).toHaveBeenCalledWith(auth, 'reveal', {
      entry_id: 'entry',
      company_id: 'client',
    });
    expect(store.getCiphertexts).not.toHaveBeenCalled();
    expect(reauth.confirm).not.toHaveBeenCalled();
  });
});

describe('credential editing', () => {
  const editor = {
    ...auth,
    permissions: [
      ...auth.permissions,
      { module: 'cofre_senhas', action: 'edit' },
    ],
  };

  it('updates metadata without changing or reading protected fields', async () => {
    const { service, store, reauth } = fixture();
    await service.edit(editor, entry.id, {
      version: 1,
      title: 'Título atualizado',
    });
    expect(store.apply).toHaveBeenCalledWith(
      editor,
      'edit',
      'entry',
      1,
      { title: 'Título atualizado' },
      undefined,
    );
    expect(store.getCiphertexts).not.toHaveBeenCalled();
    expect(reauth.confirm).not.toHaveBeenCalled();
  });

  it('rejects explicit removal of the last protected secret or note', async () => {
    const { service, store } = fixture();
    await expect(
      service.edit(editor, entry.id, {
        version: 1,
        secret: null,
        currentPassword: 'conta',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(store.apply).not.toHaveBeenCalled();
  });
});
