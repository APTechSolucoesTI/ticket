import { differenceInCalendarDays, parseISO } from "date-fns";
import type {
  VaultAttributes,
  VaultCredentialType,
  VaultCustomField,
} from "./vault-credential-types";

export const vaultCategories = {
  email: "E-mail",
  site: "Site",
  application: "Aplicativo",
  server: "Servidor",
  network: "Rede",
  database: "Banco de dados",
  api: "API",
  other: "Outro",
} as const;

export const vaultExpiryLabels = {
  expired: "Vencida",
  soon: "Vence em até 30 dias",
  valid: "Válida",
  none: "Sem expiração",
} as const;

export const vaultFieldLabels = {
  login: "Login",
  secret: "Senha / segredo",
  notes: "Notas",
} as const;
export type VaultField = keyof typeof vaultFieldLabels;
export type VaultFieldRef = VaultField | `custom:${string}`;
export const vaultFields = Object.keys(vaultFieldLabels) as VaultField[];
export const vaultCurrentPasswordMax = 4096;

export type VaultScope = { companyId?: string; equipmentId?: string; ticketId?: string };
export type VaultAttachment = {
  id: string;
  filename: string;
  description: string;
  size_bytes: number;
};
export type VaultCategory = keyof typeof vaultCategories;
export type VaultExpiry = keyof typeof vaultExpiryLabels;
export type VaultEndpoint = { label: string | null; address: string | null; port: number | null };
export const vaultEndpointLimit = 20;
export const vaultEquipmentLimit = 100;
export const vaultSubcategorySuggestions: Record<VaultCategory, readonly string[]> = {
  email: ["Caixa postal", "IMAP", "POP3", "SMTP", "Webmail"],
  site: ["Administração", "Hospedagem", "Painel", "Domínio"],
  application: ["Administração", "Licença", "Integração"],
  server: ["SSH", "Área de trabalho remota", "Virtualização", "Domínio"],
  network: ["Switch", "Roteador", "Modem", "Access Point", "Wi-Fi", "Firewall", "VPN"],
  database: ["PostgreSQL", "MySQL", "SQL Server", "MongoDB"],
  api: ["Token", "Chave de API", "Webhook", "OAuth"],
  other: [],
};
type ProtectedPresence = Record<`has_${VaultField}`, boolean>;

export type VaultEntry = ProtectedPresence & {
  attachments?: VaultAttachment[];
  id: string;
  company_id: string;
  company_name: string | null;
  equipment_id: string | null;
  equipment_name: string | null;
  equipments?: { id: string; name: string | null }[];
  title: string;
  credential_type?: VaultCredentialType;
  type_label?: string | null;
  purpose?: string | null;
  attributes?: VaultAttributes;
  custom_fields?: VaultCustomField[];
  effective_expires_at?: string | null;
  category: VaultCategory;
  subcategory?: string | null;
  address: string | null;
  port: number | null;
  endpoints?: VaultEndpoint[];
  tags: string[];
  expires_at: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  version: number;
};

export function vaultEntryProtectedFields(entry: VaultEntry) {
  const legacy = vaultFields
    .filter(
      (field) =>
        !entry.credential_type || entry.credential_type === "generic" || entry[`has_${field}`],
    )
    .map((field) => ({
      ref: field as VaultFieldRef,
      label: vaultFieldLabels[field] as string,
      present: entry[`has_${field}`],
      expiresAt: null as string | null,
      rotatedAt: null as string | null,
    }));
  return [
    ...legacy,
    ...(entry.custom_fields ?? []).map((field) => ({
      ref: `custom:${field.id}` as const,
      label: field.label,
      present: field.has_value,
      expiresAt: field.expires_at,
      rotatedAt: field.rotated_at,
    })),
  ];
}

export function vaultEntryEndpoints(
  entry: Pick<VaultEntry, "endpoints" | "address" | "port">,
): VaultEndpoint[] {
  if (entry.endpoints) {
    return entry.endpoints.map(({ label, address, port }) => ({
      label: label ?? null,
      address: address ?? null,
      port: port ?? null,
    }));
  }
  return entry.address || entry.port != null
    ? [{ label: null, address: entry.address, port: entry.port }]
    : [];
}

export type VaultOption = { id: string; name: string };
export function vaultEntryEquipments(entry: VaultEntry): VaultOption[] {
  const links =
    entry.equipments ??
    (entry.equipment_id ? [{ id: entry.equipment_id, name: entry.equipment_name }] : []);
  const normalized = links.map(({ id, name }) => ({ id, name: name ?? "Equipamento vinculado" }));
  const primary = normalized.find(({ id }) => id === entry.equipment_id);
  return primary ? [primary, ...normalized.filter(({ id }) => id !== primary.id)] : normalized;
}
export type VaultOptions = { companies: VaultOption[]; equipments: VaultOption[] };
export type VaultResult<T> = { items: T[]; total: number; page: number; pageSize: number };

export type ProtectedDraft = Record<VaultField, string> & {
  removals: Partial<Record<VaultField, boolean>>;
};

export function protectedUpdate(draft: ProtectedDraft, entry?: ProtectedPresence) {
  const patch: Partial<Record<VaultField, string | null>> = {};
  for (const field of vaultFields) {
    if (draft.removals[field] && entry?.[`has_${field}`]) patch[field] = null;
    else if (draft[field] !== "") patch[field] = draft[field];
  }
  const hasField = (field: VaultField) =>
    patch[field] === undefined ? Boolean(entry?.[`has_${field}`]) : patch[field] !== null;
  return { patch, valid: hasField("secret") || hasField("notes") };
}

export function buildVaultPath(
  path: string,
  parameters: Record<string, string | number | undefined>,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(parameters)) {
    const text = value?.toString().trim();
    if (text) query.set(key, text);
  }
  return query.size ? `${path}?${query}` : path;
}

const civilDateFormatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });

export function expiryStatus(value: string | null, now = new Date()): VaultExpiry {
  if (!value) return "none";
  const today = civilDateFormatter.format(now);
  const remaining = differenceInCalendarDays(parseISO(value.slice(0, 10)), parseISO(today));
  if (remaining < 0) return "expired";
  return remaining <= 30 ? "soon" : "valid";
}

const characterSets = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  numbers: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?",
};

export type VaultCharacterGroup = keyof typeof characterSets;
export type VaultRandomSource = { getRandomValues(buffer: Uint8Array): Uint8Array };

export function generateVaultPassword(
  length: number,
  groups: VaultCharacterGroup[],
  random: VaultRandomSource = globalThis.crypto,
) {
  const sets = [...new Set(groups)].map((group) => characterSets[group]);
  if (!Number.isInteger(length) || length < 8 || length > 128 || !sets.length) {
    throw new RangeError("Selecione grupos de caracteres e um comprimento entre 8 e 128.");
  }
  const byte = new Uint8Array(1);
  function index(size: number) {
    const limit = 256 - (256 % size);
    do random.getRandomValues(byte);
    while (byte[0] >= limit);
    return byte[0] % size;
  }
  const all = sets.join("");
  let result: string[];
  // Rejection leaves every password satisfying the selected groups equally likely.
  do result = Array.from({ length }, () => all[index(all.length)]);
  while (!sets.every((set) => result.some((character) => set.includes(character))));
  return result.join("");
}

export function requestGuard() {
  let generation = 0;
  return {
    start(readSession: () => string | null) {
      const request = ++generation;
      const session = readSession();
      return () => session !== null && generation === request && readSession() === session;
    },
    invalidate() {
      generation++;
    },
  };
}

export function vaultErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) {
    if (/incorret|inválida.*senha|senha.*inválida|confirme a senha atual/i.test(error.message))
      return "Confira a senha atual e tente novamente. Se ainda não cadastrou uma senha, use a redefinição da conta.";
    if (/redefin|senha.*cadastr/i.test(error.message))
      return "Redefina a senha da sua conta antes de continuar.";
    if (/limite|muitas tentativas/i.test(error.message))
      return "Limite de tentativas atingido. Aguarde antes de tentar novamente.";
    if (/conflito|versão|atualizada por|credencial mudou/i.test(error.message))
      return "A credencial mudou. Feche esta janela e abra o registro atualizado.";
  }
  return fallback;
}

export type VaultAttachmentDraft = VaultAttachment & { file?: File };

export function attachmentChanges(draft: VaultAttachmentDraft[], saved: VaultAttachment[]) {
  const add = draft.filter((item): item is VaultAttachmentDraft & { file: File } => !!item.file);
  const update = draft
    .filter(
      (item) =>
        !item.file &&
        saved.some(
          ({ id, description }) => id === item.id && description !== item.description.trim(),
        ),
    )
    .map(({ id, description }) => ({ id, description: description.trim() }));
  const remove = saved
    .filter(({ id }) => !draft.some((item) => item.id === id))
    .map(({ id }) => id);
  return {
    files: add.map(({ file }) => file),
    changes:
      add.length || update.length || remove.length
        ? {
            add: add.map(({ id, filename, description }) => ({
              id,
              filename,
              description: description.trim(),
            })),
            update,
            remove,
          }
        : undefined,
  };
}
