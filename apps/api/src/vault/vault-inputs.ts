import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export const vaultCategories = [
  'email',
  'site',
  'application',
  'server',
  'network',
  'database',
  'api',
  'other',
] as const;

export const identifier = z.uuid().transform((id) => id.toLowerCase());
const text = (max: number) => z.string().trim().min(1).max(max);
const finiteInteger = (min: number, max: number) =>
  z
    .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
    .pipe(z.number().int().min(min).max(max));

const paging = {
  page: finiteInteger(1, 1000000).default(1),
  pageSize: finiteInteger(10, 100)
    .refine((size) => [10, 20, 30, 50, 100].includes(size))
    .default(10),
};
const scope = {
  companyId: identifier.optional(),
  equipmentId: identifier.optional(),
  ticketId: identifier.optional(),
};
const versioned = {
  version: finiteInteger(1, 2147483647),
  ticketId: scope.ticketId,
};
const currentPassword = z.string().min(1).max(4096);
const equipmentLinks = {
  equipmentId: identifier.nullable().optional(),
  equipmentIds: z.array(identifier).max(100).optional(),
};

function validEquipmentLinks({
  equipmentId,
  equipmentIds,
}: z.output<z.ZodObject<typeof equipmentLinks>>) {
  if (equipmentIds === undefined) return true;
  if (equipmentIds.length === 0) return equipmentId === null;
  return (
    new Set(equipmentIds).size === equipmentIds.length &&
    Boolean(equipmentId && equipmentIds.includes(equipmentId))
  );
}
const viewToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const vaultAttachmentLimit = 5;
export const vaultAttachmentMaxBytes = 2 * 1024 * 1024;
export const vaultAttachmentsTotalBytes = 5 * 1024 * 1024;
const attachmentDescription = z.strictObject({
  id: identifier,
  description: text(200),
});
const attachmentUpload = attachmentDescription.extend({
  filename: text(200).refine(
    (name) =>
      name !== '.' &&
      name !== '..' &&
      [...name].every(
        (character) =>
          character !== '/' &&
          character !== '\\' &&
          character.charCodeAt(0) >= 32 &&
          character.charCodeAt(0) !== 127,
      ),
  ),
});
const attachmentChanges = z
  .strictObject({
    add: z.array(attachmentUpload).max(vaultAttachmentLimit).default([]),
    update: z
      .array(attachmentDescription)
      .max(vaultAttachmentLimit)
      .default([]),
    remove: z.array(identifier).max(vaultAttachmentLimit).default([]),
  })
  .refine(({ add, update, remove }) => {
    const ids = [
      ...add.map(({ id }) => id),
      ...update.map(({ id }) => id),
      ...remove,
    ];
    return ids.length > 0 && new Set(ids).size === ids.length;
  });
const port = z.number().int().min(1).max(65535);
const endpoint = z
  .strictObject({
    label: text(80).nullable().default(null),
    address: text(512).nullable().default(null),
    port: port.nullable().default(null),
  })
  .refine(({ address, port }) => address !== null || port !== null);
const protectedText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value === '' ? undefined : value));
const credentialTypes = [
  'generic',
  'access_point_admin',
  'printer_admin',
  'managed_switch_admin',
  'modem_admin',
  'pppoe',
  'wifi',
  'vpn_user',
  'vpn_shared_key',
  'vpn_certificate',
  'network_admin',
  'network_service',
  'network_monitoring',
  'custom',
] as const;
const attributes = z.strictObject({
  operator: text(160).optional(),
  ssid: text(160).optional(),
  profile: text(160).optional(),
  protocol: text(160).optional(),
});
const customField = z.strictObject({
  id: identifier,
  label: text(80),
  kind: z.enum(['password', 'multiline']),
  expiresAt: z.iso.date().nullable().default(null),
  value: protectedText(12000).refine(
    (value) => value == null || Buffer.byteLength(value, 'utf8') <= 28000,
  ),
});
const customFields = z
  .array(customField)
  .max(16)
  .refine(
    (fields) => new Set(fields.map(({ id }) => id)).size === fields.length,
  );
const editable = {
  ...equipmentLinks,
  title: text(160),
  category: z.enum(vaultCategories),
  subcategory: text(80).nullable().optional(),
  endpoints: z.array(endpoint).max(20).optional(),
  address: text(512).nullable().optional(),
  port: port.nullable().optional(),
  tags: z.array(text(40)).max(20).optional(),
  expiresAt: z.iso.date().nullable().optional(),
  credentialType: z.enum(credentialTypes).optional(),
  typeLabel: text(80).nullable().optional(),
  purpose: text(160).nullable().optional(),
  attributes: attributes.optional(),
  customFields: customFields.optional(),
  login: protectedText(2048),
  secret: protectedText(2048),
  notes: protectedText(12000),
  attachments: attachmentChanges.optional(),
};

export const createInput = z
  .strictObject({
    ...editable,
    companyId: identifier,
    requestId: identifier.optional(),
    ticketId: scope.ticketId,
    currentPassword,
  })
  .refine((value) =>
    Boolean(
      value.secret ||
      value.notes ||
      value.customFields?.some(({ value }) => value),
    ),
  )
  .refine(
    (value) => (value.credentialType === 'custom') === Boolean(value.typeLabel),
  )
  .refine(
    ({ attachments }) =>
      !attachments ||
      (!attachments.update.length && !attachments.remove.length),
  )
  .refine(validEquipmentLinks);

export const editInput = z
  .strictObject({
    ...z.object(editable).partial().shape,
    ...versioned,
    currentPassword: currentPassword.optional(),
  })
  .refine(validEquipmentLinks);

export const writeInput = z.strictObject(versioned);
export const detachInput = z.strictObject({
  ...versioned,
  equipmentId: identifier.optional(),
});
export const transferInput = z
  .strictObject({
    ...versioned,
    companyId: identifier,
    ...equipmentLinks,
    currentPassword,
  })
  .refine(validEquipmentLinks);
export const openInput = z.strictObject({
  ...scope,
  ...versioned,
  currentPassword,
});
export const closeInput = z.strictObject({ viewToken });
export const attachmentReadInput = z.strictObject({ ...versioned, viewToken });
export const readInput = z.strictObject({
  ...versioned,
  viewToken,
  field: z.union([
    z.enum(['login', 'secret', 'notes']),
    z
      .string()
      .startsWith('custom:')
      .transform((value) => value.slice(7))
      .pipe(identifier)
      .transform((id) => `custom:${id}` as const),
  ]),
});

export const optionsInput = z.strictObject({
  ...scope,
  search: text(160).optional(),
});
export const entryListInput = z.strictObject({
  ...scope,
  ...paging,
  title: text(160).optional(),
  search: text(160).optional(),
  category: z.enum(vaultCategories).optional(),
  credentialType: z.enum(credentialTypes).optional(),
  typeName: text(80).optional(),
  purpose: text(160).optional(),
  subcategory: text(80).optional(),
  tag: text(40).optional(),
  expiry: z.enum(['expired', 'soon', 'valid', 'none']).optional(),
  sort: z
    .enum([
      'title',
      'category',
      'subcategory',
      'company_id',
      'equipment_id',
      'expires_at',
      'created_at',
      'updated_at',
    ])
    .default('updated_at'),
  direction: z.enum(['asc', 'desc']).default('desc'),
});
export const auditInput = z.strictObject({
  ...paging,
  companyId: scope.companyId,
  entryId: identifier.optional(),
});

export function parseVault<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new BadRequestException(
      'Dados inválidos para esta operação do cofre.',
    );
  return parsed.data;
}

export type VaultScope = Pick<OptionsInput, keyof typeof scope>;
export type EntryListInput = z.output<typeof entryListInput>;
export type OptionsInput = z.output<typeof optionsInput>;
export type AuditInput = z.output<typeof auditInput>;
export type CreateInput = z.output<typeof createInput>;
export type CustomFieldInput = z.output<typeof customField>;
export type EditInput = z.output<typeof editInput>;
export type TransferInput = z.output<typeof transferInput>;
export type OpenInput = z.output<typeof openInput>;
export type ReadInput = z.output<typeof readInput>;
export type AttachmentChanges = z.output<typeof attachmentChanges>;
export type AttachmentReadInput = z.output<typeof attachmentReadInput>;
export type WriteInput = z.output<typeof writeInput>;
