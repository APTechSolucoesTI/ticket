import { ConfigService } from '@nestjs/config';
import type { Json } from '@apticket/shared-types/database';
import type { Env } from '../config/env.validation';
import { SupabaseService } from '../supabase/supabase.service';
import {
  VaultCryptography,
  vaultAttachmentContext,
  type VaultCipherContext,
} from './vault-cryptography';

const fields = ['login', 'secret', 'notes'] as const;
type CipherColumn = `${(typeof fields)[number]}_ciphertext`;
type Ciphertexts = Record<CipherColumn, string | null> & {
  custom_ciphertexts?: Json;
};

export function prepareVaultRotation(
  cryptography: VaultCryptography,
  context: Omit<VaultCipherContext, 'field'>,
  fieldsToCheck: Ciphertexts,
  apply: boolean,
) {
  const activeKey = cryptography.activeKeyId;
  const counts = new Map<string, number>();
  const patch: Partial<Record<CipherColumn, string>> & {
    custom_ciphertexts?: Record<string, string>;
    attachment_ciphertexts?: Record<string, string>;
  } = {};
  function rotated(envelope: string, field: VaultCipherContext['field']) {
    // Authentication also verifies the envelope format and the key ID.
    const value = cryptography.decrypt(envelope, { ...context, field });
    const [, keyId] = envelope.split('.', 3);
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
    return apply && keyId !== activeKey
      ? cryptography.encrypt(value, { ...context, field })
      : undefined;
  }
  for (const field of fields) {
    const column = `${field}_ciphertext` as const;
    const envelope = fieldsToCheck[column];
    const replacement = envelope && rotated(envelope, field);
    if (replacement) patch[column] = replacement;
  }
  const custom = (fieldsToCheck.custom_ciphertexts ?? {}) as Record<
    string,
    string
  >;
  for (const [id, envelope] of Object.entries(custom)) {
    const replacement = rotated(envelope, `custom:${id}`);
    if (replacement) {
      patch.custom_ciphertexts ??= { ...custom };
      patch.custom_ciphertexts[id] = replacement;
    }
  }
  return { counts, patch };
}

export function prepareVaultAttachmentRotation(
  cryptography: VaultCryptography,
  tenantId: string,
  entryId: string,
  attachment: { id: string; ciphertext: string },
  apply: boolean,
) {
  const context = vaultAttachmentContext(tenantId, entryId, attachment.id);
  const value = cryptography.decryptBytes(attachment.ciphertext, context);
  const [, keyId] = attachment.ciphertext.split('.', 3);
  const replacement =
    apply && keyId !== cryptography.activeKeyId
      ? cryptography.encryptBytes(value, context)
      : undefined;
  return { keyId, replacement };
}

async function rotateVault(
  { client }: SupabaseService,
  cryptography: VaultCryptography,
  apply: boolean,
) {
  const activeKey = cryptography.activeKeyId;
  const totals = new Map<string, number>();
  let lastId: string | undefined;
  let updated = 0;
  let conflicts = 0;

  while (true) {
    let query = client
      .from('vault_entries')
      .select(
        'id,tenant_id,company_id,version,login_ciphertext,secret_ciphertext,notes_ciphertext,custom_ciphertexts,attachments:vault_entry_attachments(id)',
      )
      .order('id')
      .limit(100);
    if (lastId) query = query.gt('id', lastId);
    const { data: entries, error } = await query;
    if (error) throw new Error('vault_rotation_read_failed');
    if (!entries?.length) break;
    for (const entry of entries) {
      const context = {
        tenantId: entry.tenant_id,
        companyId: entry.company_id,
        entryId: entry.id,
      };
      const { counts, patch } = prepareVaultRotation(
        cryptography,
        context,
        entry,
        apply,
      );
      for (const [key, count] of counts)
        totals.set(key, (totals.get(key) ?? 0) + count);
      if (entry.attachments.length) {
        const result = await client
          .from('vault_entry_attachments')
          .select('id,ciphertext')
          .eq('tenant_id', entry.tenant_id)
          .eq('entry_id', entry.id)
          .in(
            'id',
            entry.attachments.map(({ id }) => id),
          );
        if (result.error) throw new Error('vault_rotation_read_failed');
        if (result.data.length !== entry.attachments.length) {
          conflicts++;
          lastId = entry.id;
          continue;
        }
        for (const attachment of result.data) {
          const { keyId, replacement } = prepareVaultAttachmentRotation(
            cryptography,
            entry.tenant_id,
            entry.id,
            attachment,
            apply,
          );
          totals.set(keyId, (totals.get(keyId) ?? 0) + 1);
          if (replacement) {
            patch.attachment_ciphertexts ??= {};
            patch.attachment_ciphertexts[attachment.id] = replacement;
          }
        }
      }
      if (Object.keys(patch).length) {
        const result = await client.rpc('vault_apply', {
          _tenant_id: entry.tenant_id,
          _actor_id: null,
          _session_version: null,
          _action: 'rotate',
          _entry_id: entry.id,
          _expected_version: entry.version,
          _payload: patch,
          _ticket_id: null,
        });
        if (result.error?.code === '40001' || result.error?.code === 'P0002')
          conflicts++;
        else if (result.error) throw new Error('vault_rotation_write_failed');
        else updated++;
      }
      lastId = entry.id;
    }
  }
  return {
    activeKey,
    envelopes: Object.fromEntries(totals),
    updated,
    conflicts,
  };
}

async function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || (mode !== '--check' && mode !== '--apply')) {
    console.error('Uso: node dist/vault/vault-key-rotation.js --check|--apply');
    process.exitCode = 2;
    return;
  }
  // This standalone command uses only the API's database and key configuration.
  const config = new ConfigService<Env, true>();
  const supabase = new SupabaseService(config);
  const cryptography = new VaultCryptography(
    process.env.VAULT_ACTIVE_KEY_ID,
    process.env.VAULT_KEYS_JSON,
  );
  const summary = await rotateVault(supabase, cryptography, mode === '--apply');
  console.log(JSON.stringify(summary));
  if (summary.conflicts) process.exitCode = 1;
}

if (require.main === module) {
  void main().catch(() => {
    console.error(
      'Operação de chave do cofre interrompida. Confira a configuração e a integridade dos dados.',
    );
    process.exitCode = 1;
  });
}
