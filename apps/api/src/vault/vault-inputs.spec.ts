import {
  createInput,
  editInput,
  entryListInput,
  readInput,
} from './vault-inputs';

const companyId = '8c2f6026-465e-427a-985b-e5bbae147107';

describe('vault inputs', () => {
  it('requires a customer and a usable secret or note for creation', () => {
    const base = {
      title: 'Domínio',
      category: 'server',
      currentPassword: 'conta',
    };
    expect(createInput.safeParse({ ...base, secret: 'segredo' }).success).toBe(
      false,
    );
    expect(
      createInput.safeParse({ ...base, companyId, login: 'admin' }).success,
    ).toBe(false);
    expect(
      createInput.safeParse({ ...base, companyId, notes: 'nota protegida' })
        .success,
    ).toBe(true);
  });

  it('distinguishes blank, explicit removal, and a replacement', () => {
    expect(editInput.parse({ version: 1, secret: '' }).secret).toBeUndefined();
    expect(editInput.parse({ version: 1, secret: null }).secret).toBeNull();
    expect(editInput.parse({ version: 1, secret: ' novo ' }).secret).toBe(
      ' novo ',
    );
    expect(editInput.safeParse({ version: 1, companyId }).success).toBe(false);
  });

  it('rejects unlisted sorting and first-party contexts with malformed IDs', () => {
    expect(
      entryListInput.safeParse({ sort: 'secret_ciphertext' }).success,
    ).toBe(false);
    expect(entryListInput.safeParse({ ticketId: 'wrong' }).success).toBe(false);
    expect(entryListInput.parse({}).pageSize).toBe(10);
    expect(
      readInput.safeParse({
        version: 1,
        field: 'notes',
        currentPassword: 'conta',
      }).success,
    ).toBe(true);
  });
});
