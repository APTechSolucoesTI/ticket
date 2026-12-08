import { VaultCryptography } from './vault-cryptography';
import { prepareVaultRotation } from './vault-key-rotation';

const keys = JSON.stringify({ old: '04'.repeat(32), next: '05'.repeat(32) });
const previous = new VaultCryptography('old', keys);
const active = new VaultCryptography('next', keys);
const context = {
  tenantId: 'tenant',
  companyId: 'client',
  entryId: 'credential',
};
const mixed = {
  login_ciphertext: active.encrypt('admin', { ...context, field: 'login' }),
  notes_ciphertext: previous.encrypt('nota', { ...context, field: 'notes' }),
  secret_ciphertext: null,
};

describe('vault key rotation', () => {
  it('checks every field and rewrites only envelopes using retired keys', () => {
    const { counts, patch } = prepareVaultRotation(
      active,
      context,
      mixed,
      true,
    );
    expect(counts).toEqual(
      new Map([
        ['next', 1],
        ['old', 1],
      ]),
    );
    expect(Object.keys(patch)).toEqual(['notes_ciphertext']);
    expect(patch.notes_ciphertext).toMatch(/^v1\.next\./);
    expect(
      active.decrypt(patch.notes_ciphertext!, { ...context, field: 'notes' }),
    ).toBe('nota');
  });

  it('performs a read-only check and fails closed on damaged ciphertext', () => {
    expect(prepareVaultRotation(active, context, mixed, false).patch).toEqual(
      {},
    );
    expect(() =>
      prepareVaultRotation(
        active,
        context,
        {
          ...mixed,
          login_ciphertext: 'v1.next.invalid',
        },
        false,
      ),
    ).toThrow('Conteúdo protegido indisponível.');
  });
});
