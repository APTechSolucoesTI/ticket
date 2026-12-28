import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthContext } from '../auth/supabase-auth.guard';
import {
  VaultCryptography,
  type VaultField,
  type VaultFieldRef,
} from './vault-cryptography';
import type {
  AuditInput,
  CreateInput,
  CustomFieldInput,
  EditInput,
  EntryListInput,
  OpenInput,
  OptionsInput,
  ReadInput,
  TransferInput,
  VaultScope,
  WriteInput,
} from './vault-inputs';
import { VaultReauthentication } from './vault-reauthentication';
import { VaultViewSessions } from './vault-view-sessions';
import {
  VaultStore,
  hasVaultAccess,
  type DeniedReferences,
  type VaultAttempt,
  type VaultEntry,
  type VaultPayload,
} from './vault-store';

const requiredAction: Record<VaultAttempt, string> = {
  list: 'view',
  detail: 'view',
  options: 'view',
  audit: 'audit',
  create: 'create',
  edit: 'edit',
  detach: 'edit',
  transfer: 'edit',
  delete: 'delete',
  reveal: 'reveal',
  copy: 'reveal',
};
export const protectedFields: readonly VaultField[] = [
  'login',
  'secret',
  'notes',
];
const metadataFields = {
  equipmentId: 'equipment_id',
  equipmentIds: 'equipment_ids',
  title: 'title',
  category: 'category',
  subcategory: 'subcategory',
  endpoints: 'endpoints',
  address: 'address',
  port: 'port',
  tags: 'tags',
  expiresAt: 'expires_at',
  credentialType: 'credential_type',
  typeLabel: 'type_label',
  purpose: 'purpose',
  attributes: 'attributes',
} as const;

function customMetadata(fields: CustomFieldInput[]) {
  return fields.map(({ id, label, kind, expiresAt }) => ({
    id,
    label,
    kind,
    expires_at: expiresAt,
  }));
}

function savedCustomFields(entry: VaultEntry) {
  return Array.isArray(entry.custom_fields)
    ? (entry.custom_fields as { id: string; has_value: boolean }[])
    : [];
}

function customEnvelopes(
  value: Awaited<
    ReturnType<VaultStore['getCiphertexts']>
  >['custom_ciphertexts'],
) {
  return (value ?? {}) as Record<string, string>;
}

function metadata(input: EditInput | CreateInput): VaultPayload {
  const result: VaultPayload = {};
  for (const [key, column] of Object.entries(metadataFields)) {
    const value = input[key as keyof typeof metadataFields];
    if (value !== undefined) result[column] = value;
  }
  return result;
}

function denied() {
  return new ForbiddenException('Acesso ao cofre não permitido.');
}

@Injectable()
export class VaultService {
  constructor(
    private readonly store: VaultStore,
    private readonly cryptography: VaultCryptography,
    private readonly reauth: VaultReauthentication,
    private readonly viewSessions: VaultViewSessions,
  ) {}

  private async authorized<T>(
    auth: AuthContext,
    attempt: VaultAttempt,
    run: (references: DeniedReferences) => Promise<T>,
  ): Promise<T> {
    const references: DeniedReferences = {};
    try {
      if (
        !hasVaultAccess(auth, 'clientes') ||
        !hasVaultAccess(auth, 'cofre_senhas') ||
        !hasVaultAccess(auth, 'cofre_senhas', requiredAction[attempt])
      )
        throw denied();
      return await run(references);
    } catch (error) {
      if (
        error instanceof HttpException &&
        [403, 404, 429].includes(error.getStatus())
      ) {
        await this.store.deny(auth, attempt, references);
      }
      throw error;
    }
  }

  private async scopedEntry(
    auth: AuthContext,
    id: string,
    scope: VaultScope,
    refs: DeniedReferences,
    version?: number,
  ) {
    const entry = await this.store.getEntry(auth, id);
    if (
      (scope.companyId && entry.company_id !== scope.companyId) ||
      (scope.equipmentId &&
        entry.equipment_id !== scope.equipmentId &&
        !entry.equipment_links?.some(
          (link) => link.equipment_id === scope.equipmentId,
        ))
    )
      throw denied();
    // Resolve ticket after establishing the entry's authorized metadata scope.
    refs.entry_id = entry.id;
    refs.company_id = entry.company_id;
    const equipmentId = scope.equipmentId ?? entry.equipment_id;
    if (equipmentId) refs.equipment_id = equipmentId;
    if (scope.ticketId) {
      await this.store.resolveScope(auth, {
        companyId: entry.company_id,
        ticketId: scope.ticketId,
      });
      refs.ticket_id = scope.ticketId;
    }
    if (version !== undefined && entry.version !== version) {
      throw new ConflictException(
        'A credencial mudou. Atualize os dados e tente novamente.',
      );
    }
    return entry;
  }

  private encryptedChanges(
    auth: AuthContext,
    companyId: string,
    entryId: string,
    input: CreateInput | EditInput,
  ) {
    const result: VaultPayload = {};
    for (const field of protectedFields) {
      const value = input[field];
      if (value !== undefined) {
        result[`${field}_ciphertext`] =
          value === null
            ? null
            : this.cryptography.encrypt(value, {
                tenantId: auth.tenantId,
                companyId,
                entryId,
                field,
              });
      }
    }
    return result;
  }

  private customChanges(
    auth: AuthContext,
    companyId: string,
    entryId: string,
    fields: CustomFieldInput[],
    previous: Record<string, string>,
  ) {
    const ciphertexts: Record<string, string> = {};
    for (const { id, value } of fields) {
      if (value) {
        ciphertexts[id] = this.cryptography.encrypt(value, {
          tenantId: auth.tenantId,
          companyId,
          entryId,
          field: `custom:${id}`,
        });
      } else if (value === undefined && previous[id]) {
        ciphertexts[id] = previous[id];
      }
    }
    return {
      custom_fields: customMetadata(fields),
      custom_ciphertexts: ciphertexts,
    };
  }

  list(auth: AuthContext, input: EntryListInput) {
    return this.authorized(auth, 'list', () => this.store.list(auth, input));
  }

  open(auth: AuthContext, id: string, input: OpenInput, authorization: string) {
    return this.authorized(auth, 'detail', async (refs) => {
      const entry = await this.scopedEntry(
        auth,
        id,
        input,
        refs,
        input.version,
      );
      await this.reauth.confirm(auth, input.currentPassword);
      await this.store.apply(
        auth,
        'detail',
        id,
        input.version,
        {},
        input.ticketId,
      );
      const [result] = await this.store.withNames(auth, [entry]);
      const view = await this.viewSessions.create(
        auth,
        authorization,
        id,
        entry.version,
        input.ticketId,
      );
      return { entry: result, ...view };
    });
  }

  close(
    auth: AuthContext,
    id: string,
    viewToken: string,
    authorization: string,
  ) {
    return this.viewSessions.close(auth, authorization, id, viewToken);
  }

  options(auth: AuthContext, input: OptionsInput) {
    return this.authorized(auth, 'options', () =>
      this.store.options(auth, input),
    );
  }

  audit(auth: AuthContext, input: AuditInput) {
    return this.authorized(auth, 'audit', () => this.store.audit(auth, input));
  }

  create(auth: AuthContext, input: CreateInput) {
    return this.authorized(auth, 'create', async (refs) => {
      const { companyId, ticketId, equipmentId } = input;
      await this.store.resolveScope(auth, {
        companyId,
        ticketId,
        equipmentId: equipmentId ?? undefined,
      });
      refs.company_id = companyId;
      if (equipmentId) refs.equipment_id = equipmentId;
      if (ticketId) refs.ticket_id = ticketId;
      await this.reauth.confirm(auth, input.currentPassword);
      const id = input.requestId ?? randomUUID();
      await this.store.apply(
        auth,
        'create',
        id,
        null,
        {
          ...metadata(input),
          ...this.encryptedChanges(auth, companyId, id, input),
          ...(input.customFields &&
            this.customChanges(auth, companyId, id, input.customFields, {})),
          company_id: companyId,
        },
        ticketId,
      );
      return { id };
    });
  }

  edit(auth: AuthContext, id: string, input: EditInput) {
    return this.authorized(auth, 'edit', async (refs) => {
      const entry = await this.scopedEntry(
        auth,
        id,
        { ticketId: input.ticketId },
        refs,
        input.version,
      );
      if (input.equipmentId) {
        await this.store.resolveScope(auth, {
          companyId: entry.company_id,
          equipmentId: input.equipmentId,
        });
      }
      const previousFields = savedCustomFields(entry);
      const draftFields = input.customFields;
      const customValuesChanged =
        draftFields &&
        (draftFields.some(({ value }) => value !== undefined) ||
          previousFields.some(
            ({ id: fieldId, has_value }) =>
              has_value && !draftFields.some((field) => field.id === fieldId),
          ));
      if (
        customValuesChanged ||
        protectedFields.some((field) => input[field] !== undefined)
      ) {
        await this.reauth.confirm(auth, input.currentPassword);
        const hasSecret =
          input.secret === undefined ? entry.has_secret : input.secret !== null;
        const hasNotes =
          input.notes === undefined ? entry.has_notes : input.notes !== null;
        const hasCustom = draftFields
          ? draftFields.some(({ id: fieldId, value }) =>
              value === undefined
                ? previousFields.some(
                    ({ id, has_value }) => id === fieldId && has_value,
                  )
                : Boolean(value),
            )
          : previousFields.some(({ has_value }) => has_value);
        if (!hasSecret && !hasNotes && !hasCustom) {
          throw new BadRequestException(
            'Mantenha ao menos uma senha, nota ou campo protegido.',
          );
        }
      }
      const patch = {
        ...metadata(input),
        ...this.encryptedChanges(auth, entry.company_id, id, input),
      };
      if (draftFields) {
        if (customValuesChanged) {
          const previous = previousFields.some(({ has_value }) => has_value)
            ? customEnvelopes(
                (await this.store.getCiphertexts(auth, entry))
                  .custom_ciphertexts,
              )
            : {};
          Object.assign(
            patch,
            this.customChanges(
              auth,
              entry.company_id,
              id,
              draftFields,
              previous,
            ),
          );
        } else {
          patch.custom_fields = customMetadata(draftFields);
        }
      }
      if (Object.keys(patch).length) {
        await this.store.apply(
          auth,
          'edit',
          id,
          input.version,
          patch,
          input.ticketId,
        );
      }
    });
  }

  write(
    auth: AuthContext,
    id: string,
    input: WriteInput & { equipmentId?: string },
    action: 'delete' | 'detach',
  ) {
    return this.authorized(auth, action, async (refs) => {
      await this.scopedEntry(auth, id, input, refs, input.version);
      await this.store.apply(
        auth,
        action,
        id,
        input.version,
        action === 'detach' && input.equipmentId
          ? { equipment_id: input.equipmentId }
          : {},
        input.ticketId,
      );
    });
  }

  transfer(auth: AuthContext, id: string, input: TransferInput) {
    return this.authorized(auth, 'transfer', async (refs) => {
      const entry = await this.scopedEntry(
        auth,
        id,
        { ticketId: input.ticketId },
        refs,
        input.version,
      );
      if (entry.company_id === input.companyId) {
        throw new BadRequestException(
          'Selecione outro cliente para a transferência.',
        );
      }
      await this.store.resolveScope(auth, {
        companyId: input.companyId,
        equipmentId: input.equipmentId ?? undefined,
      });
      await this.reauth.confirm(auth, input.currentPassword);
      const ciphertexts = await this.store.getCiphertexts(auth, entry);
      const destination: VaultPayload = {
        company_id: input.companyId,
        equipment_id: input.equipmentId ?? null,
      };
      if (input.equipmentIds !== undefined)
        destination.equipment_ids = input.equipmentIds;
      for (const field of protectedFields) {
        const column = `${field}_ciphertext` as const;
        const value = ciphertexts[column];
        destination[column] =
          value === null
            ? null
            : this.cryptography.encrypt(
                this.decrypt(auth, entry, field, value),
                {
                  tenantId: auth.tenantId,
                  companyId: input.companyId,
                  entryId: id,
                  field,
                },
              );
      }
      if (ciphertexts.custom_ciphertexts) {
        destination.custom_ciphertexts = Object.fromEntries(
          Object.entries(customEnvelopes(ciphertexts.custom_ciphertexts)).map(
            ([fieldId, envelope]) => {
              const field = `custom:${fieldId}` as const;
              return [
                fieldId,
                this.cryptography.encrypt(
                  this.decrypt(auth, entry, field, envelope),
                  {
                    tenantId: auth.tenantId,
                    companyId: input.companyId,
                    entryId: id,
                    field,
                  },
                ),
              ];
            },
          ),
        );
      }
      await this.store.apply(
        auth,
        'transfer',
        id,
        input.version,
        destination,
        input.ticketId,
      );
    });
  }

  disclose(
    auth: AuthContext,
    id: string,
    input: ReadInput,
    action: 'reveal' | 'copy',
    authorization: string,
  ) {
    return this.authorized(auth, action, async (refs) => {
      const entry = await this.scopedEntry(
        auth,
        id,
        input,
        refs,
        input.version,
      );
      await this.viewSessions.assertActive(auth, authorization, id, input);
      const ciphertexts = await this.store.getCiphertexts(auth, entry);
      const envelope =
        input.field === 'login' ||
        input.field === 'secret' ||
        input.field === 'notes'
          ? ciphertexts[`${input.field}_ciphertext`]
          : customEnvelopes(ciphertexts.custom_ciphertexts)[
              input.field.slice(7)
            ];
      if (!envelope)
        throw new NotFoundException('Campo protegido não encontrado.');
      const value = this.decrypt(auth, entry, input.field, envelope);
      await this.store.apply(
        auth,
        action,
        id,
        input.version,
        { field: input.field },
        input.ticketId,
      );
      await this.viewSessions.assertActive(auth, authorization, id, input);
      return { value };
    });
  }

  private decrypt(
    auth: AuthContext,
    entry: VaultEntry,
    field: VaultFieldRef,
    value: string,
  ) {
    return this.cryptography.decrypt(value, {
      tenantId: auth.tenantId,
      companyId: entry.company_id,
      entryId: entry.id,
      field,
    });
  }
}
