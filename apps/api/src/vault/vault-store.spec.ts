import { createClient } from '@supabase/supabase-js';
import type { Database } from '@apticket/shared-types/database';
import type { AuthContext } from '../auth/supabase-auth.guard';
import { auditInput, entryListInput } from './vault-inputs';
import { VaultStore } from './vault-store';

const auth: AuthContext = {
  userId: 'operator',
  tenantId: 'tenant',
  sessionVersion: 0,
  name: 'Operador',
  email: 'operador@example.invalid',
  roles: [],
  permissions: [],
};

function fixture(respond?: (url: URL) => Response) {
  const requests: URL[] = [];
  const client = createClient<Database, 'apticket'>(
    'http://localhost:4123',
    'fixture-key',
    {
      db: { schema: 'apticket' },
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input) => {
          const url = new URL(input instanceof Request ? input.url : input);
          requests.push(url);
          if (respond) return Promise.resolve(respond(url));
          return Promise.resolve(
            new Response('[]', {
              headers: {
                'Content-Type': 'application/json',
                'Content-Range': '*/0',
              },
            }),
          );
        },
      },
    },
  );
  return { requests, store: new VaultStore({ client }) };
}

describe('vault persistence queries', () => {
  it('projects metadata and excludes equipment links without that module permission', async () => {
    const { store, requests } = fixture();
    await store.list(auth, entryListInput.parse({}));
    const query = requests[0].searchParams;
    expect(query.get('tenant_id')).toBe('eq.tenant');
    expect(query.get('equipment_id')).toBe('is.null');
    expect(query.get('select')).toContain('has_secret');
    expect(query.get('select')).not.toMatch(/ciphertext|\*/);
  });

  it('filters by any equipment link and keeps the complete list with the primary first', async () => {
    const secondary = '8c2f6026-465e-427a-985b-e5bbae147108';
    const primary = '8c2f6026-465e-427a-985b-e5bbae147109';
    const company = { id: 'company', name: 'Company' };
    const { store, requests } = fixture((url) => {
      if (url.pathname.endsWith('/equipments'))
        return Response.json({ company_id: company.id });
      if (url.pathname.endsWith('/companies')) {
        return Response.json(
          url.searchParams.get('id')?.startsWith('in.') ? [company] : company,
        );
      }
      return Response.json(
        [
          {
            id: 'entry',
            company_id: company.id,
            equipment_id: primary,
            equipment_links: [
              { equipment_id: secondary, equipment: { name: 'Switch' } },
              { equipment_id: primary, equipment: { name: 'Modem' } },
            ],
          },
        ],
        { headers: { 'Content-Range': '0-0/1' } },
      );
    });
    const result = await store.list(
      { ...auth, permissions: [{ module: 'equipamentos', action: 'view' }] },
      entryListInput.parse({ equipmentId: secondary }),
    );
    const query = requests.find((url) =>
      url.pathname.endsWith('/vault_entries'),
    )?.searchParams;
    expect(query?.get('equipment_match.equipment_id')).toBe(`eq.${secondary}`);
    expect(query?.get('equipment_id')).toBeNull();
    expect(query?.get('select')).toContain(
      'equipment_match:vault_entry_equipments!inner()',
    );
    expect(result.items[0]).toMatchObject({
      equipment_name: 'Modem',
      equipments: [
        { id: primary, name: 'Modem' },
        { id: secondary, name: 'Switch' },
      ],
    });
  });

  it('passes each tag as one PostgreSQL array element including quotes and backslashes', async () => {
    const { store, requests } = fixture();
    await store.list(auth, entryListInput.parse({ tag: 'Client "A", B\\C' }));
    expect(requests[0].searchParams.get('tags')).toBe(
      'cs.{"Client \\"A\\", B\\\\C"}',
    );
  });

  it('searches the metadata projection and filters subcategory for the authorized tenant', async () => {
    const { store, requests } = fixture();
    await store.list(
      auth,
      entryListInput.parse({
        search: 'smtp_%',
        category: 'email',
        subcategory: 'Envio',
        credentialType: 'custom',
        purpose: 'Atendimento',
        expiry: 'none',
        sort: 'expires_at',
      }),
    );
    const query = requests[0].searchParams;
    expect(query.get('tenant_id')).toBe('eq.tenant');
    expect(query.get('category')).toBe('eq.email');
    expect(query.get('inventory_search_text')).toBe('ilike.%smtp\\_\\%%');
    expect(query.get('subcategory')).toBe('ilike.%Envio%');
    expect(query.get('credential_type')).toBe('eq.custom');
    expect(query.get('purpose')).toBe('ilike.%Atendimento%');
    expect(query.get('effective_expires_at')).toBe('is.null');
    expect(query.get('order')).toMatch(/^effective_expires_at\./);
    expect(query.get('select')).toContain('endpoints');
    expect(query.get('select')).not.toContain('search_text');
    expect(query.get('select')).not.toContain('custom_ciphertexts');
  });

  it('returns the last valid page when a deletion invalidates the current one', async () => {
    const { store, requests } = fixture((url) =>
      url.searchParams.get('offset') === '20'
        ? Response.json(
            { code: 'PGRST103', message: 'Fixture range invalid' },
            { status: 416 },
          )
        : Response.json([], { headers: { 'Content-Range': '0-9/15' } }),
    );
    const result = await store.list(auth, entryListInput.parse({ page: 3 }));
    expect(result).toMatchObject({ total: 15, page: 2, pageSize: 10 });
    expect(requests.map((url) => url.searchParams.get('offset'))).toEqual([
      '20',
      '0',
      '10',
    ]);
  });

  it('redacts equipment and ticket activity from restricted audit readers', async () => {
    const { store, requests } = fixture(() =>
      Response.json([
        {
          id: 'event',
          actor_id: null,
          action: 'edit',
          equipment_id: 'equipment',
          ticket_id: 'ticket',
          changed_fields: ['equipment_id', 'equipment_ids', 'title'],
        },
      ]),
    );
    const result = await store.audit(auth, auditInput.parse({}));
    expect(result.items[0]).toMatchObject({
      equipment_id: null,
      ticket_id: null,
      changed_fields: ['title'],
    });
    expect(requests[0].searchParams.get('action')).toBe('neq.detach');
  });
});
