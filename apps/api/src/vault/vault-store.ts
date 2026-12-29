import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Database, Json } from '@apticket/shared-types/database';
import type { AuthContext } from '../auth/supabase-auth.guard';
import { SupabaseService } from '../supabase/supabase.service';
import type {
  AuditInput,
  EntryListInput,
  OptionsInput,
  VaultScope,
} from './vault-inputs';

export const metadataColumns =
  'id,company_id,equipment_id,title,category,subcategory,address,port,endpoints,tags,expires_at,has_login,has_secret,has_notes,created_by,updated_by,created_at,updated_at,version,credential_type,type_label,purpose,attributes,custom_fields,effective_expires_at';
const linkedMetadataColumns =
  `${metadataColumns},equipment_links:vault_entry_equipments(equipment_id,equipment:equipments!vault_entry_equipments_equipment_fk(name))` as const;
const ciphertextColumns =
  'login_ciphertext,secret_ciphertext,notes_ciphertext,custom_ciphertexts';
const attachmentColumns = 'id,filename,description,size_bytes,created_at';
const auditColumns =
  'id,actor_id,entry_id,company_id,destination_company_id,equipment_id,ticket_id,action,attempted_action,changed_fields,protected_field_events,created_at';

type VaultRow = Database['apticket']['Tables']['vault_entries']['Row'];
export type VaultEntry = Pick<
  VaultRow,
  | 'id'
  | 'company_id'
  | 'equipment_id'
  | 'title'
  | 'category'
  | 'subcategory'
  | 'address'
  | 'port'
  | 'endpoints'
  | 'tags'
  | 'expires_at'
  | 'has_login'
  | 'has_secret'
  | 'has_notes'
  | 'created_by'
  | 'updated_by'
  | 'created_at'
  | 'updated_at'
  | 'version'
> & {
  credential_type?: string;
  type_label?: string | null;
  purpose?: string | null;
  attributes?: Json;
  custom_fields?: Json;
  effective_expires_at?: string | null;
  equipment_links?: {
    equipment_id: string;
    equipment: { name: string } | null;
  }[];
};
type Ciphertexts = Pick<
  VaultRow,
  'login_ciphertext' | 'secret_ciphertext' | 'notes_ciphertext'
> & { custom_ciphertexts?: Json };
export type VaultAttempt =
  | 'list'
  | 'detail'
  | 'options'
  | 'audit'
  | 'create'
  | 'edit'
  | 'detach'
  | 'transfer'
  | 'delete'
  | 'reveal'
  | 'copy';
export type VaultWrite = Exclude<VaultAttempt, 'list' | 'options' | 'audit'>;
export type VaultPayload = Record<string, Json>;
export type DeniedReferences = {
  entry_id?: string;
  company_id?: string;
  equipment_id?: string;
  ticket_id?: string;
};
type NamedRow = { id: string; name: string };

function enforceDatabaseResult(error: { code: string } | null) {
  if (!error) return;
  switch (error.code) {
    case '42501':
      throw new ForbiddenException(
        'Acesso ao cofre não permitido para este vínculo.',
      );
    case 'P0002':
      throw new NotFoundException('Credencial não encontrada.');
    case '40001':
    case '23505':
      throw new ConflictException(
        'A credencial mudou. Atualize os dados e tente novamente.',
      );
    case '23503':
    case '23514':
    case '22023':
      throw new BadRequestException(
        'Vínculo ou dados da credencial inválidos.',
      );
    default:
      throw new ServiceUnavailableException(
        'Operação do cofre temporariamente indisponível.',
      );
  }
}

export function hasVaultAccess(
  auth: AuthContext,
  module: string,
  action = 'view',
) {
  return auth.permissions.some(
    (permission) =>
      permission.module === module && permission.action === action,
  );
}

function requireScope(allowed: unknown): asserts allowed {
  if (!allowed)
    throw new ForbiddenException(
      'Acesso ao cofre não permitido para este vínculo.',
    );
}

function range({ page, pageSize }: { page: number; pageSize: number }) {
  const start = (page - 1) * pageSize;
  return [start, start + pageSize - 1] as const;
}

async function readPage<T>(
  { page: requestedPage, pageSize }: { page: number; pageSize: number },
  read: (page: number) => PromiseLike<{
    data: T[] | null;
    count: number | null;
    error: { code: string } | null;
  }>,
) {
  let page = requestedPage;
  let result = await read(page);
  if (
    page > 1 &&
    (result.error?.code === 'PGRST103' ||
      (!result.error && (result.count ?? 0) <= (page - 1) * pageSize))
  ) {
    const firstPage = await read(1);
    enforceDatabaseResult(firstPage.error);
    page = Math.max(
      1,
      Math.min(page, Math.ceil((firstPage.count ?? 0) / pageSize)),
    );
    result = page === 1 ? firstPage : await read(page);
    if (result.error?.code === 'PGRST103' && page > 1) {
      // A second concurrent deletion can invalidate the recalculated page.
      page = 1;
      result = await read(page);
    }
  }
  enforceDatabaseResult(result.error);
  return { rows: result.data ?? [], total: result.count ?? 0, page, pageSize };
}

function searchPattern(value: string) {
  return `%${value.replace(/[\\%_*]/g, '\\$&')}%`;
}

function datesForExpiry() {
  const now = new Date();
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo',
  }).format(now);
  const boundary = new Date(`${today}T00:00:00Z`);
  boundary.setUTCDate(boundary.getUTCDate() + 30);
  return { today, upcoming: boundary.toISOString().slice(0, 10) };
}

@Injectable()
export class VaultStore {
  constructor(private readonly supabase: SupabaseService) {}

  private get db() {
    return this.supabase.client;
  }

  async resolveScope(auth: AuthContext, scope: VaultScope) {
    let { companyId } = scope;
    const { equipmentId, ticketId } = scope;
    if (equipmentId) {
      requireScope(hasVaultAccess(auth, 'equipamentos'));
      const { data, error } = await this.db
        .from('equipments')
        .select('company_id')
        .eq('tenant_id', auth.tenantId)
        .eq('id', equipmentId)
        .maybeSingle();
      enforceDatabaseResult(error);
      requireScope(data && (!companyId || data.company_id === companyId));
      companyId = data.company_id;
    }
    if (ticketId) {
      requireScope(hasVaultAccess(auth, 'tickets'));
      const { data, error } = await this.db
        .from('tickets')
        .select('company_id')
        .eq('tenant_id', auth.tenantId)
        .eq('id', ticketId)
        .maybeSingle();
      enforceDatabaseResult(error);
      requireScope(
        data?.company_id && (!companyId || companyId === data.company_id),
      );
      companyId = data.company_id;
    }
    if (companyId) {
      const { data, error } = await this.db
        .from('companies')
        .select('id')
        .eq('tenant_id', auth.tenantId)
        .eq('id', companyId)
        .maybeSingle();
      enforceDatabaseResult(error);
      requireScope(data);
    }
    return { companyId, equipmentId, ticketId };
  }

  async getEntry(auth: AuthContext, id: string): Promise<VaultEntry> {
    let query = this.db
      .from('vault_entries')
      .select(linkedMetadataColumns)
      .eq('tenant_id', auth.tenantId)
      .eq('id', id);
    if (!hasVaultAccess(auth, 'equipamentos'))
      query = query.is('equipment_id', null);
    const { data, error } = await query.maybeSingle();
    enforceDatabaseResult(error);
    if (!data) throw new NotFoundException('Credencial não encontrada.');
    return data;
  }

  async getCiphertexts(
    auth: AuthContext,
    entry: VaultEntry,
  ): Promise<Ciphertexts> {
    const { data, error } = await this.db
      .from('vault_entries')
      .select(ciphertextColumns)
      .eq('tenant_id', auth.tenantId)
      .eq('id', entry.id)
      .eq('company_id', entry.company_id)
      .eq('version', entry.version)
      .maybeSingle();
    enforceDatabaseResult(error);
    if (!data)
      throw new ConflictException(
        'A credencial mudou. Atualize os dados e tente novamente.',
      );
    return data;
  }

  async listAttachments(auth: AuthContext, entry: VaultEntry) {
    const { data, error } = await this.db
      .from('vault_entry_attachments')
      .select(attachmentColumns)
      .eq('tenant_id', auth.tenantId)
      .eq('entry_id', entry.id)
      .order('created_at')
      .order('id');
    enforceDatabaseResult(error);
    return data ?? [];
  }

  async getAttachment(
    auth: AuthContext,
    entry: VaultEntry,
    attachmentId: string,
  ) {
    const { data, error } = await this.db
      .from('vault_entry_attachments')
      .select('ciphertext,size_bytes')
      .eq('tenant_id', auth.tenantId)
      .eq('entry_id', entry.id)
      .eq('id', attachmentId)
      .maybeSingle();
    enforceDatabaseResult(error);
    if (!data) throw new NotFoundException('Anexo não encontrado.');
    return data;
  }

  async list(auth: AuthContext, input: EntryListInput) {
    const { companyId, equipmentId } = await this.resolveScope(auth, input);
    const columns = equipmentId
      ? (`${linkedMetadataColumns},equipment_match:vault_entry_equipments!inner()` as const)
      : linkedMetadataColumns;
    let query = this.db
      .from('vault_entries')
      .select(columns, { count: 'exact' })
      .eq('tenant_id', auth.tenantId);
    if (companyId) query = query.eq('company_id', companyId);
    if (equipmentId)
      query = query.eq('equipment_match.equipment_id', equipmentId);
    if (!hasVaultAccess(auth, 'equipamentos'))
      query = query.is('equipment_id', null);
    if (input.category) query = query.eq('category', input.category);
    if (input.credentialType)
      query = query.eq('credential_type', input.credentialType);
    if (input.typeName)
      query = query.ilike('type_label', searchPattern(input.typeName));
    if (input.purpose)
      query = query.ilike('purpose', searchPattern(input.purpose));
    if (input.title) query = query.ilike('title', searchPattern(input.title));
    if (input.search)
      query = query.ilike('inventory_search_text', searchPattern(input.search));
    if (input.subcategory)
      query = query.ilike('subcategory', searchPattern(input.subcategory));
    if (input.tag) {
      const tag = input.tag.replace(/["\\]/g, '\\$&');
      query = query.contains('tags', `{"${tag}"}`);
    }
    if (input.expiry) {
      const { today, upcoming } = datesForExpiry();
      switch (input.expiry) {
        case 'expired':
          query = query.lt('effective_expires_at', today);
          break;
        case 'soon':
          query = query
            .gte('effective_expires_at', today)
            .lte('effective_expires_at', upcoming);
          break;
        case 'valid':
          query = query.gt('effective_expires_at', upcoming);
          break;
        case 'none':
          query = query.is('effective_expires_at', null);
          break;
      }
    }
    const ordered = query
      .order(
        input.sort === 'expires_at' ? 'effective_expires_at' : input.sort,
        {
          ascending: input.direction === 'asc',
          nullsFirst: false,
        },
      )
      .order('id');
    const { rows, ...pagination } = await readPage(input, (page) =>
      ordered
        .range(...range({ page, pageSize: input.pageSize }))
        .overrideTypes<VaultEntry[], { merge: false }>(),
    );
    return { items: await this.withNames(auth, rows), ...pagination };
  }

  async withNames(auth: AuthContext, entries: VaultEntry[]) {
    const ids = new Set(entries.map((entry) => entry.company_id));
    const companies = await this.namedCompanies(auth.tenantId, ids);
    return entries.map(({ equipment_links, ...entry }) => {
      const primary = equipment_links?.find(
        (link) => link.equipment_id === entry.equipment_id,
      );
      const equipments = (equipment_links ?? [])
        .filter((link) => link.equipment_id !== entry.equipment_id)
        .map(({ equipment_id, equipment }) => ({
          id: equipment_id,
          name: equipment?.name ?? null,
        }))
        .sort((first, second) => first.id.localeCompare(second.id));
      if (entry.equipment_id) {
        equipments.unshift({
          id: entry.equipment_id,
          name: primary?.equipment?.name ?? null,
        });
      }
      return {
        ...entry,
        company_name: companies.get(entry.company_id) ?? null,
        equipment_name: primary?.equipment?.name ?? null,
        equipments,
      };
    });
  }

  private async namedCompanies(tenant: string, ids: Set<string>) {
    if (!ids.size) return new Map<string, string>();
    const { data, error } = await this.db
      .from('companies')
      .select('id,name')
      .eq('tenant_id', tenant)
      .in('id', [...ids]);
    enforceDatabaseResult(error);
    return new Map(data?.map(({ id, name }) => [id, name]));
  }

  async options(auth: AuthContext, input: OptionsInput) {
    const { companyId, equipmentId } = await this.resolveScope(auth, input);
    const pattern = input.search ? searchPattern(input.search) : null;
    let companyQuery = this.db
      .from('companies')
      .select('id,name')
      .eq('tenant_id', auth.tenantId);
    if (companyId) companyQuery = companyQuery.eq('id', companyId);
    else if (pattern) companyQuery = companyQuery.ilike('name', pattern);
    const { data, error } = await companyQuery
      .order('name')
      .order('id')
      .limit(100);
    enforceDatabaseResult(error);

    let equipments: NamedRow[] = [];
    if (companyId && hasVaultAccess(auth, 'equipamentos')) {
      let query = this.db
        .from('equipments')
        .select('id,name')
        .eq('tenant_id', auth.tenantId)
        .eq('company_id', companyId);
      if (equipmentId) query = query.eq('id', equipmentId);
      else if (pattern) query = query.ilike('name', pattern);
      const result = await query.order('name').order('id').limit(100);
      enforceDatabaseResult(result.error);
      equipments = result.data ?? [];
    }
    return { companies: data ?? [], equipments };
  }

  async audit(auth: AuthContext, input: AuditInput) {
    const equipmentAllowed = hasVaultAccess(auth, 'equipamentos');
    const ticketsAllowed = hasVaultAccess(auth, 'tickets');
    let query = this.db
      .from('vault_audit')
      .select(auditColumns, { count: 'exact' })
      .eq('tenant_id', auth.tenantId);
    if (input.companyId) {
      query = query.or(
        `company_id.eq.${input.companyId},destination_company_id.eq.${input.companyId}`,
      );
    }
    if (input.entryId) query = query.eq('entry_id', input.entryId);
    if (!equipmentAllowed) {
      query = query
        .neq('action', 'detach')
        .or('attempted_action.is.null,attempted_action.neq.detach');
    }
    const ordered = query.order('created_at', { ascending: false }).order('id');
    const { rows: events, ...pagination } = await readPage(input, (page) =>
      ordered.range(...range({ page, pageSize: input.pageSize })),
    );
    const ids = [
      ...new Set(
        events.flatMap((event) => (event.actor_id ? [event.actor_id] : [])),
      ),
    ];
    const names = new Map<string, string>();
    if (ids.length) {
      const profiles = await this.db
        .from('profiles')
        .select('id,name')
        .eq('tenant_id', auth.tenantId)
        .in('id', ids);
      enforceDatabaseResult(profiles.error);
      for (const profile of profiles.data ?? [])
        names.set(profile.id, profile.name);
    }
    return {
      items: events.map((event) => ({
        ...event,
        actor_name: event.actor_id ? (names.get(event.actor_id) ?? null) : null,
        equipment_id: equipmentAllowed ? event.equipment_id : null,
        ticket_id: ticketsAllowed ? event.ticket_id : null,
        changed_fields: equipmentAllowed
          ? event.changed_fields
          : event.changed_fields.filter(
              (field) => field !== 'equipment_id' && field !== 'equipment_ids',
            ),
      })),
      ...pagination,
    };
  }

  async apply(
    auth: AuthContext,
    action: VaultWrite,
    id: string,
    version: number | null,
    payload: VaultPayload,
    ticketId?: string,
  ) {
    const { error } = await this.db.rpc('vault_apply', {
      _tenant_id: auth.tenantId,
      _actor_id: auth.userId,
      _session_version: auth.sessionVersion,
      _action: action,
      _entry_id: id,
      _expected_version: version,
      _payload: payload,
      _ticket_id: ticketId ?? null,
    });
    enforceDatabaseResult(error);
  }

  async deny(
    auth: AuthContext,
    attempt: VaultAttempt,
    references: DeniedReferences,
  ) {
    const identity = {
      tenant_id: auth.tenantId,
      actor_id: auth.userId,
      attempted_action: attempt,
    };
    let { error } = await this.db
      .from('vault_audit')
      .insert({ ...identity, ...references });
    // Permission or reference scope can change after the request's first check.
    if (error?.code === '42501' && Object.keys(references).length) {
      ({ error } = await this.db.from('vault_audit').insert(identity));
    }
    if (error)
      throw new ServiceUnavailableException(
        'Operação do cofre temporariamente indisponível.',
      );
  }
}
