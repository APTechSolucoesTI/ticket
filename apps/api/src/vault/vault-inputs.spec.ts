import {
  createInput,
  editInput,
  entryListInput,
  openInput,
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
        viewToken: 'A'.repeat(43),
      }).success,
    ).toBe(true);
    expect(
      readInput.safeParse({
        version: 1,
        field: 'notes',
        currentPassword: 'conta',
      }).success,
    ).toBe(false);
    expect(
      openInput.safeParse({ version: 1, currentPassword: 'conta' }).success,
    ).toBe(true);
  });

  it('normalizes labeled endpoints and preserves support for legacy fields', () => {
    expect(
      editInput.parse({
        version: 1,
        subcategory: '  IMAP  ',
        endpoints: [
          { address: ' mail.example.test ', label: ' Entrada ', port: 993 },
          { port: 587 },
        ],
      }),
    ).toMatchObject({
      subcategory: 'IMAP',
      endpoints: [
        { address: 'mail.example.test', label: 'Entrada', port: 993 },
        { address: null, label: null, port: 587 },
      ],
    });
    expect(
      editInput.parse({ version: 1, address: 'host', port: 993 }),
    ).toMatchObject({ address: 'host', port: 993 });
    expect(
      editInput.safeParse({ version: 1, endpoints: [{ label: 'Entrada' }] })
        .success,
    ).toBe(false);
    expect(
      editInput.safeParse({
        version: 1,
        endpoints: [{ address: 'host', port: 65536 }],
      }).success,
    ).toBe(false);
    expect(
      editInput.safeParse({
        version: 1,
        endpoints: Array(21).fill({ port: 443 }),
      }).success,
    ).toBe(false);
    expect(
      entryListInput.parse({
        search: 'smtp',
        subcategory: 'SMTP',
        sort: 'subcategory',
      }),
    ).toMatchObject({
      search: 'smtp',
      subcategory: 'SMTP',
      sort: 'subcategory',
    });
  });
});
