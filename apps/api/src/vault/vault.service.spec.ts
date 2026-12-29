import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuthContext } from '../auth/supabase-auth.guard';
import type { FileSecurityService } from '../files/file-security.service';
import {
  VaultCryptography,
  vaultAttachmentContext,
} from './vault-cryptography';
import { prepareVaultAttachmentRotation } from './vault-key-rotation';
import type { VaultStore } from './vault-store';
import { VaultService } from './vault.service';
import type { VaultReauthentication } from './vault-reauthentication';
import type { VaultViewSessions } from './vault-view-sessions';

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
  viewToken: 'v'.repeat(43),
  field: 'secret',
} as const;
const authorization = 'Bearer fixture-access-session';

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
    apply: jest
      .fn<ReturnType<VaultStore['apply']>, Parameters<VaultStore['apply']>>()
      .mockResolvedValue(undefined),
    deny: jest.fn().mockResolvedValue(undefined),
    resolveScope: jest.fn().mockResolvedValue({ companyId: entry.company_id }),
    withNames: jest.fn().mockResolvedValue([entry]),
    listAttachments: jest.fn().mockResolvedValue([]),
    getAttachment: jest.fn(),
  };
  const files = {
    validateVaultAttachment: jest.fn().mockResolvedValue(undefined),
  };
  const reauth = { confirm: jest.fn().mockResolvedValue(undefined) };
  const views = {
    create: jest
      .fn()
      .mockResolvedValue({ viewToken: input.viewToken, expiresIn: 300 }),
    assertActive: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
  };
  const service = new VaultService(
    store as unknown as VaultStore,
    crypto,
    reauth as unknown as VaultReauthentication,
    views as unknown as VaultViewSessions,
    files as unknown as FileSecurityService,
  );
  return { store, reauth, views, service, crypto, files };
}

describe('attachments', () => {
  const id = 'db610000-0000-4000-8000-000000000001';
  const bytes = Buffer.from([0, 255, 254, 65]);
  const context = vaultAttachmentContext(auth.tenantId, entry.id, id);

  it('scans the upload before storing encrypted bytes and metadata', async () => {
    const { service, store, files, crypto } = fixture();
    const actor = {
      ...auth,
      permissions: [
        ...auth.permissions,
        { module: 'cofre_senhas', action: 'edit' },
      ],
    };
    const draft = { id, filename: 'vpn.ovpn', description: 'Perfil da VPN' };
    const edit = {
      version: 1,
      currentPassword: 'conta',
      attachments: { add: [draft], update: [], remove: [] },
    };
    const upload = { buffer: bytes } as Express.Multer.File;
    files.validateVaultAttachment.mockRejectedValueOnce(
      new BadRequestException(),
    );
    await expect(
      service.edit(actor, entry.id, edit, [upload]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(store.apply).not.toHaveBeenCalled();
    await service.edit(actor, entry.id, edit, [upload]);
    expect(files.validateVaultAttachment).toHaveBeenLastCalledWith(
      bytes,
      draft.filename,
    );
    const added = (
      store.apply.mock.calls[0][4] as {
        attachments: { add: { ciphertext: string }[] };
      }
    ).attachments.add[0];
    expect(added).toMatchObject({ ...draft, size_bytes: bytes.length });
    expect(crypto.decryptBytes(added.ciphertext, context)).toEqual(bytes);
  });

  it('requires an active view, audits disclosure, and preserves binary data during key rotation', async () => {
    const { service, store, views, crypto } = fixture();
    const ciphertext = crypto.encryptBytes(bytes, context);
    store.getAttachment.mockResolvedValue({
      ciphertext,
      size_bytes: bytes.length,
    });
    const grant = { version: input.version, viewToken: input.viewToken };
    views.assertActive.mockRejectedValueOnce(new ForbiddenException());
    const download = () =>
      service.downloadAttachment(auth, entry.id, id, grant, authorization);
    await expect(download()).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.getAttachment).not.toHaveBeenCalled();
    await expect(download()).resolves.toEqual(bytes);
    expect(store.apply).toHaveBeenCalledWith(
      auth,
      'reveal',
      entry.id,
      1,
      { attachment_id: id },
      undefined,
    );

    const nextKey = new VaultCryptography(
      'next',
      JSON.stringify({ k: '10'.repeat(32), next: '20'.repeat(32) }),
    );
    const rotated = prepareVaultAttachmentRotation(
      nextKey,
      auth.tenantId,
      entry.id,
      { id, ciphertext },
      true,
    );
    expect(rotated.keyId).toBe('k');
    expect(nextKey.decryptBytes(rotated.replacement!, context)).toEqual(bytes);
  });
});

describe('typed fields', () => {
  const fieldId = '8c2f6026-465e-427a-985b-e5bbae147108';
  const field = `custom:${fieldId}` as const;
  const actor = {
    ...auth,
    permissions: [
      ...auth.permissions,
      { module: 'cofre_senhas', action: 'create' },
      { module: 'cofre_senhas', action: 'edit' },
    ],
  };
  const draft = {
    id: fieldId,
    label: 'Chave Wi-Fi',
    kind: 'password' as const,
    expiresAt: null,
  };

  it('writes individually authenticated envelopes and requires a valid view for disclosure', async () => {
    const { service, store, reauth, views, crypto } = fixture();
    await service.create(actor, {
      companyId: entry.company_id,
      requestId: entry.id,
      title: 'Rede de visitantes',
      category: 'network',
      credentialType: 'wifi',
      purpose: 'Visitantes',
      currentPassword: 'conta',
      login: undefined,
      secret: undefined,
      notes: undefined,
      customFields: [{ ...draft, value: 'valor sintético' }],
    });
    const payload = store.apply.mock.calls[0][4] as {
      custom_fields: unknown[];
      custom_ciphertexts: Record<string, string>;
    };
    expect(payload.custom_fields).toEqual([
      { id: fieldId, label: draft.label, kind: draft.kind, expires_at: null },
    ]);
    expect(JSON.stringify(payload)).not.toContain('valor sintético');
    const context = {
      tenantId: actor.tenantId,
      companyId: entry.company_id,
      entryId: entry.id,
      field,
    };
    expect(crypto.decrypt(payload.custom_ciphertexts[fieldId], context)).toBe(
      'valor sintético',
    );
    expect(() =>
      crypto.decrypt(payload.custom_ciphertexts[fieldId], {
        ...context,
        field: 'secret',
      }),
    ).toThrow();
    store.getCiphertexts.mockResolvedValue({
      custom_ciphertexts: payload.custom_ciphertexts,
    });
    views.assertActive.mockRejectedValueOnce(new ForbiddenException());
    await expect(
      service.disclose(
        actor,
        entry.id,
        { ...input, field },
        'reveal',
        authorization,
      ),
    ).rejects.toThrow();
    expect(store.getCiphertexts).not.toHaveBeenCalled();
    await expect(
      service.disclose(
        actor,
        entry.id,
        { ...input, field },
        'reveal',
        authorization,
      ),
    ).resolves.toEqual({ value: 'valor sintético' });
    expect(store.apply).toHaveBeenLastCalledWith(
      actor,
      'reveal',
      entry.id,
      1,
      { field },
      undefined,
    );
    expect(reauth.confirm).toHaveBeenCalledTimes(1);
  });

  it('lets operators change field metadata without reading values and requires confirmation to remove a protected value', async () => {
    const { service, store, reauth } = fixture();
    store.getEntry.mockResolvedValue({
      ...entry,
      has_secret: false,
      custom_fields: [{ id: fieldId, has_value: true }],
    });
    await service.edit(actor, entry.id, {
      version: 1,
      customFields: [{ ...draft, expiresAt: '2030-01-01', value: undefined }],
    });
    expect(store.getCiphertexts).not.toHaveBeenCalled();
    expect(reauth.confirm).not.toHaveBeenCalled();
    expect(store.apply).toHaveBeenLastCalledWith(
      actor,
      'edit',
      entry.id,
      1,
      {
        custom_fields: [
          {
            id: fieldId,
            label: draft.label,
            kind: draft.kind,
            expires_at: '2030-01-01',
          },
        ],
      },
      undefined,
    );
    await expect(
      service.edit(actor, entry.id, {
        version: 1,
        currentPassword: 'conta',
        customFields: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(reauth.confirm).toHaveBeenCalledWith(actor, 'conta');
    expect(store.apply).toHaveBeenCalledTimes(1);
  });
});

describe('credential disclosure', () => {
  it('accepts opening from a secondary equipment and denies an unrelated device', async () => {
    const { service, store, reauth } = fixture();
    const operator = {
      ...auth,
      permissions: [
        ...auth.permissions,
        { module: 'equipamentos', action: 'view' },
      ],
    };
    store.getEntry.mockResolvedValue({
      ...entry,
      equipment_id: 'primary',
      equipment_links: [{ equipment_id: 'secondary' }],
    });
    await expect(
      service.open(
        operator,
        entry.id,
        {
          equipmentId: 'secondary',
          version: 1,
          currentPassword: 'conta',
        },
        authorization,
      ),
    ).resolves.toMatchObject({ viewToken: input.viewToken });
    await expect(
      service.open(
        operator,
        entry.id,
        {
          equipmentId: 'unrelated',
          version: 1,
          currentPassword: 'conta',
        },
        authorization,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(reauth.confirm).toHaveBeenCalledTimes(1);
  });

  it('confirms the account before returning details and a view session, including for view-only users', async () => {
    const { service, store, reauth } = fixture();
    const viewer = {
      ...auth,
      permissions: auth.permissions.filter(
        (permission) => permission.action !== 'reveal',
      ),
    };
    await expect(
      service.open(
        viewer,
        entry.id,
        { version: 1, currentPassword: 'conta' },
        authorization,
      ),
    ).resolves.toEqual({ entry, viewToken: input.viewToken, expiresIn: 300 });
    expect(reauth.confirm).toHaveBeenCalledWith(viewer, 'conta');
    expect(store.apply).toHaveBeenCalledWith(
      viewer,
      'detail',
      entry.id,
      1,
      {},
      undefined,
    );
    expect(store.getCiphertexts).not.toHaveBeenCalled();
  });

  it('does not issue a session or fetch display names for an incorrect password', async () => {
    const { service, store, reauth, views } = fixture();
    reauth.confirm.mockRejectedValueOnce(new ForbiddenException());
    await expect(
      service.open(
        auth,
        entry.id,
        { version: 1, currentPassword: 'incorreta' },
        authorization,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(views.create).not.toHaveBeenCalled();
    expect(store.withNames).not.toHaveBeenCalled();
    expect(store.apply).not.toHaveBeenCalled();
  });

  it('reuses the view session and only returns protected content after the versioned audit', async () => {
    const { service, store, reauth, views } = fixture();
    await expect(
      service.disclose(auth, entry.id, input, 'copy', authorization),
    ).resolves.toEqual({ value: 'segredo' });
    expect(reauth.confirm).not.toHaveBeenCalled();
    expect(views.assertActive).toHaveBeenCalledWith(
      auth,
      authorization,
      entry.id,
      input,
    );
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
      service.disclose(denied, entry.id, input, 'reveal', authorization),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.deny).toHaveBeenCalledWith(denied, 'reveal', {});
    expect(store.getCiphertexts).not.toHaveBeenCalled();
    expect(reauth.confirm).not.toHaveBeenCalled();
  });

  it('returns no value when the audited version changes', async () => {
    const { service, store } = fixture();
    store.apply.mockRejectedValue(new ConflictException('Registro alterado.'));
    await expect(
      service.disclose(auth, entry.id, input, 'reveal', authorization),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('fails closed when the audit write is unavailable', async () => {
    const { service, store } = fixture();
    store.apply.mockRejectedValue(new ServiceUnavailableException());
    await expect(
      service.disclose(auth, entry.id, input, 'reveal', authorization),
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
        authorization,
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

  it('fails closed before reading a secret for an expired or closed view session', async () => {
    const { service, store, views } = fixture();
    views.assertActive.mockRejectedValueOnce(new ForbiddenException());
    await expect(
      service.disclose(auth, entry.id, input, 'reveal', authorization),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(store.getCiphertexts).not.toHaveBeenCalled();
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
