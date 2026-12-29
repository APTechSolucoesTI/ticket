import { ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';

export type VaultField = 'login' | 'secret' | 'notes';
export type VaultFieldRef = VaultField | `custom:${string}`;
export type VaultCipherContext = {
  tenantId: string;
  companyId: string | null;
  entryId: string;
  field: VaultFieldRef | `attachment:${string}`;
};

export function vaultAttachmentContext(
  tenantId: string,
  entryId: string,
  id: string,
): VaultCipherContext {
  // An attachment follows the same credential when it is transferred within its tenant.
  return { tenantId, entryId, companyId: null, field: `attachment:${id}` };
}

const format = 'v1';
const keyIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const keysSchema = z.record(keyIdSchema, z.string().regex(/^[a-fA-F0-9]{64}$/));
const ivSize = 12;
const tagSize = 16;

function unavailable() {
  return new ServiceUnavailableException('Conteúdo protegido indisponível.');
}

function aad(context: VaultCipherContext, keyId: string) {
  const { tenantId, companyId, entryId, field } = context;
  return Buffer.from(
    JSON.stringify([
      'apticket-vault',
      format,
      tenantId,
      companyId,
      entryId,
      field,
      keyId,
    ]),
  );
}

function decode(value: string, size?: number) {
  const bytes = Buffer.from(value, 'base64url');
  if (
    !value ||
    bytes.toString('base64url') !== value ||
    (size !== undefined && bytes.length !== size)
  ) {
    throw unavailable();
  }
  return bytes;
}

export class VaultCryptography {
  private readonly keys = new Map<string, Buffer>();
  private readonly active: string | undefined;

  constructor(active: string | undefined, encodedKeys: string | undefined) {
    if (!active || !encodedKeys) return;
    try {
      const parsed = keysSchema.safeParse(JSON.parse(encodedKeys));
      if (!parsed.success || !Object.hasOwn(parsed.data, active)) return;
      for (const [id, hex] of Object.entries(parsed.data)) {
        this.keys.set(id, Buffer.from(hex, 'hex'));
      }
      this.active = active;
    } catch {
      // Invalid configuration leaves the vault closed without logging key data.
    }
  }

  get activeKeyId() {
    if (!this.active) throw unavailable();
    return this.active;
  }

  encrypt(value: string, context: VaultCipherContext) {
    return this.encryptBytes(Buffer.from(value, 'utf8'), context);
  }

  encryptBytes(value: Buffer, context: VaultCipherContext) {
    const keyId = this.activeKeyId;
    const key = this.keys.get(keyId);
    if (!key || !value.length) throw unavailable();
    try {
      const iv = randomBytes(ivSize);
      const cipher = createCipheriv('aes-256-gcm', key, iv, {
        authTagLength: tagSize,
      });
      cipher.setAAD(aad(context, keyId));
      const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
      return [
        format,
        keyId,
        iv.toString('base64url'),
        cipher.getAuthTag().toString('base64url'),
        ciphertext.toString('base64url'),
      ].join('.');
    } catch {
      throw unavailable();
    }
  }

  decrypt(envelope: string, context: VaultCipherContext) {
    return this.decryptBytes(envelope, context).toString('utf8');
  }

  decryptBytes(envelope: string, context: VaultCipherContext) {
    const parts = envelope.split('.');
    if (parts.length !== 5 || parts[0] !== format || !this.active)
      throw unavailable();
    const [, keyId, iv, tag, ciphertext] = parts;
    const key = this.keys.get(keyId);
    if (!key) throw unavailable();
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        decode(iv, ivSize),
        { authTagLength: tagSize },
      );
      decipher.setAAD(aad(context, keyId));
      decipher.setAuthTag(decode(tag, tagSize));
      return Buffer.concat([
        decipher.update(decode(ciphertext)),
        decipher.final(),
      ]);
    } catch {
      throw unavailable();
    }
  }
}
