import {
  VaultCryptography,
  type VaultCipherContext,
} from './vault-cryptography';

const context: VaultCipherContext = {
  tenantId: 'tenant-a',
  companyId: 'client-a',
  entryId: 'entry-a',
  field: 'secret',
};
const keys = { k1: '01'.repeat(32), k2: '02'.repeat(32) };
const configured = (active = 'k1') =>
  new VaultCryptography(active, JSON.stringify(keys));

describe('VaultCryptography', () => {
  it('encrypts recoverable values with a fresh IV for each operation', () => {
    const crypto = configured();
    const first = crypto.encrypt('Segredo de teste 🌐', context);
    const second = crypto.encrypt('Segredo de teste 🌐', context);

    expect(first).not.toContain('Segredo');
    expect(first.split('.')[2]).not.toBe(second.split('.')[2]);
    expect(crypto.decrypt(first, context)).toBe('Segredo de teste 🌐');
  });

  it('authenticates the whole record context and the ciphertext', () => {
    const crypto = configured();
    const encrypted = crypto.encrypt('segredo', context);
    for (const mismatch of [
      { tenantId: 'other' },
      { companyId: 'other' },
      { entryId: 'other' },
      { field: 'notes' as const },
    ]) {
      expect(() =>
        crypto.decrypt(encrypted, { ...context, ...mismatch }),
      ).toThrow('Conteúdo protegido indisponível.');
    }
    const parts = encrypted.split('.');
    parts[4] = Buffer.alloc(7, 0xff).toString('base64url');
    expect(() => crypto.decrypt(parts.join('.'), context)).toThrow(
      'Conteúdo protegido indisponível.',
    );
    expect(() => crypto.decrypt('segredo em texto claro', context)).toThrow(
      'Conteúdo protegido indisponível.',
    );
  });

  it('reads with earlier keys and fails closed without the required key', () => {
    const encrypted = configured().encrypt('segredo', context);
    expect(configured('k2').decrypt(encrypted, context)).toBe('segredo');
    expect(configured('k2').encrypt('segredo', context)).toMatch(/^v1\.k2\./);
    const withoutOldKey = new VaultCryptography(
      'k2',
      JSON.stringify({ k2: keys.k2 }),
    );
    expect(() => withoutOldKey.decrypt(encrypted, context)).toThrow(
      'Conteúdo protegido indisponível.',
    );
  });

  it('keeps a missing or invalid secret configuration closed', () => {
    expect(() =>
      new VaultCryptography(undefined, undefined).encrypt('segredo', context),
    ).toThrow('Conteúdo protegido indisponível.');
    expect(() =>
      new VaultCryptography('k1', '{"k1":"invalid"}').encrypt(
        'segredo',
        context,
      ),
    ).toThrow('Conteúdo protegido indisponível.');
  });
});
