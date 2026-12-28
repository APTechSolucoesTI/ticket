import type { VaultEntry } from "./vault-model";

export const vaultCredentialTypes = {
  generic: "Geral",
  modem_admin: "Administração de modem ou roteador",
  pppoe: "Conexão PPPoE",
  wifi: "Wi-Fi",
  vpn_user: "VPN por usuário",
  vpn_shared_key: "Chave compartilhada de VPN",
  vpn_certificate: "Certificado de VPN",
  network_admin: "Administração de rede",
  network_service: "Conta de serviço de rede",
  network_monitoring: "Monitoramento de rede",
  custom: "Tipo personalizado",
} as const;

export const vaultAttributeLabels = {
  operator: "Operadora",
  ssid: "SSID",
  profile: "Perfil",
  protocol: "Protocolo",
} as const;

export type VaultCredentialType = keyof typeof vaultCredentialTypes;
export type VaultAttribute = keyof typeof vaultAttributeLabels;
export type VaultAttributes = Partial<Record<VaultAttribute, string>>;
export type VaultProtectedKind = "password" | "multiline";
export type VaultCustomField = {
  id: string;
  label: string;
  kind: VaultProtectedKind;
  expires_at: string | null;
  has_value: boolean;
  rotated_at: string | null;
};
export type VaultFieldEvent = {
  id: string;
  label: string;
  action: "added" | "rotated" | "removed" | "reveal" | "copy";
};
export type VaultFieldDraft = {
  id: string;
  label: string;
  kind: VaultProtectedKind;
  expiresAt: string;
  value: string;
};
export type VaultTypeDraft = {
  credentialType: VaultCredentialType;
  typeLabel: string;
  purpose: string;
  attributes: VaultAttributes;
  fields: VaultFieldDraft[];
};

type Preset = {
  attributes: VaultAttribute[];
  fields: { label: string; kind?: VaultProtectedKind }[];
  purposes?: string[];
};

export const vaultPresets: Partial<Record<VaultCredentialType, Preset>> = {
  modem_admin: {
    attributes: ["operator"],
    fields: [
      { label: "Login administrativo" },
      { label: "Senha administrativa" },
      { label: "PIN do equipamento" },
    ],
    purposes: ["Administração local", "Administração remota"],
  },
  pppoe: {
    attributes: ["operator"],
    fields: [{ label: "Usuário PPPoE" }, { label: "Senha PPPoE" }],
    purposes: ["Link principal", "Link de contingência"],
  },
  wifi: {
    attributes: ["ssid", "protocol"],
    fields: [{ label: "Senha Wi-Fi" }, { label: "PIN WPS" }],
    purposes: ["Corporativa", "Visitantes", "IoT"],
  },
  vpn_user: {
    attributes: ["profile", "protocol"],
    fields: [{ label: "Usuário VPN" }, { label: "Senha VPN" }, { label: "Código de recuperação" }],
    purposes: ["Acesso individual", "Acesso temporário"],
  },
  vpn_shared_key: {
    attributes: ["profile", "protocol"],
    fields: [{ label: "Chave pré-compartilhada (PSK)" }],
    purposes: ["VPN entre sites", "Acesso compartilhado"],
  },
  vpn_certificate: {
    attributes: ["profile", "protocol"],
    fields: [
      { label: "Certificado (PEM ou Base64)", kind: "multiline" },
      { label: "Chave privada (PEM ou Base64)", kind: "multiline" },
      { label: "Senha do certificado" },
    ],
    purposes: ["Certificado individual", "Certificado do equipamento"],
  },
  network_admin: {
    attributes: ["protocol"],
    fields: [
      { label: "Login administrativo" },
      { label: "Senha administrativa" },
      { label: "Segredo de privilégio" },
    ],
    purposes: ["Administração", "Acesso de emergência"],
  },
  network_service: {
    attributes: ["profile", "protocol"],
    fields: [
      { label: "Conta de serviço" },
      { label: "Senha do serviço" },
      { label: "Token de acesso" },
    ],
    purposes: ["Integração", "Automação", "Backup"],
  },
  network_monitoring: {
    attributes: ["protocol"],
    fields: [
      { label: "Usuário SNMP" },
      { label: "Comunidade SNMP" },
      { label: "Chave de autenticação" },
      { label: "Chave de privacidade" },
    ],
    purposes: ["Monitoramento", "Inventário"],
  },
};

export const vaultProtectedFieldLimit = 16;
export const vaultAttributeKeys = Object.keys(vaultAttributeLabels) as VaultAttribute[];

export function vaultTypeLabel(entry: VaultEntry) {
  return entry.type_label || vaultCredentialTypes[entry.credential_type ?? "generic"];
}

export function initialVaultTypeDraft(entry?: VaultEntry): VaultTypeDraft {
  return {
    credentialType: entry?.credential_type ?? "generic",
    typeLabel: entry?.type_label ?? "",
    purpose: entry?.purpose ?? "",
    attributes: entry?.attributes ?? {},
    fields: (entry?.custom_fields ?? []).map(({ id, label, kind, expires_at }) => ({
      id,
      label,
      kind,
      expiresAt: expires_at ?? "",
      value: "",
    })),
  };
}

export function prepareVaultTypeChange(draft: VaultTypeDraft, entry?: VaultEntry) {
  const previous = entry?.custom_fields ?? [];
  const fields = draft.fields.filter(
    (field) => field.value || field.expiresAt || previous.some(({ id }) => id === field.id),
  );
  const changedValues =
    fields.some(({ value }) => Boolean(value)) ||
    previous.some(({ id, has_value }) => has_value && !fields.some((field) => field.id === id));
  const hasValue = fields.some(
    (field) => field.value || previous.some(({ id, has_value }) => id === field.id && has_value),
  );
  const customFields = fields.map(({ id, label, kind, expiresAt, value }) => ({
    id,
    label: label.trim(),
    kind,
    expiresAt: expiresAt || null,
    value: value || undefined,
  }));
  const changedFields =
    customFields.length !== previous.length ||
    customFields.some(
      (field, index) =>
        field.id !== previous[index]?.id ||
        field.label !== previous[index].label ||
        field.kind !== previous[index].kind ||
        field.expiresAt !== previous[index].expires_at ||
        field.value !== undefined,
    );
  const attributes = Object.fromEntries(
    vaultAttributeKeys.flatMap((key) => {
      const value = draft.attributes[key]?.trim();
      return value ? [[key, value]] : [];
    }),
  );
  const purpose = draft.purpose.trim() || null;
  const typeLabel = draft.credentialType === "custom" ? draft.typeLabel.trim() : null;
  return {
    changedValues,
    hasValue,
    customFields,
    patch: {
      credentialType:
        draft.credentialType !== (entry?.credential_type ?? "generic")
          ? draft.credentialType
          : undefined,
      typeLabel: typeLabel !== (entry?.type_label ?? null) ? typeLabel : undefined,
      purpose: purpose !== (entry?.purpose ?? null) ? purpose : undefined,
      attributes: vaultAttributeKeys.some((key) => attributes[key] !== entry?.attributes?.[key])
        ? attributes
        : undefined,
      customFields: changedFields ? customFields : undefined,
    },
  };
}
