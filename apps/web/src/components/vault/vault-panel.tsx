import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import {
  ArrowLeftRight,
  ClipboardList,
  Ellipsis,
  Eye,
  ListFilter,
  LockKeyhole,
  Pencil,
  Plus,
  Search,
  Trash2,
  Unlink2,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { toast } from "sonner";
import {
  ConfigurableTable,
  type ListColumn,
  type SortState,
} from "@/components/configurable-table";
import { EmptyState, ErrorState, LoadingState } from "@/components/data-state";
import { PageHeader } from "@/components/empty-stub";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSavedTablePageSize } from "@/hooks/use-column-preferences";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/lib/auth";
import { backendClient } from "@/lib/backend-client";
import { useVaultSearch } from "./use-vault-action";
import { canViewPasswordVault } from "@/lib/permission-catalog";
import { ReadOnlyProvider } from "@/lib/permission-ui";
import { usePermissions } from "@/lib/use-permissions";
import { VaultAccessDialog } from "./vault-access-dialog";
import { VaultAudit } from "./vault-audit";
import {
  vaultCredentialTypes,
  vaultTypeLabel,
  type VaultCredentialType,
} from "./vault-credential-types";
import { VaultOptionSelect, vaultButtonClass } from "./vault-controls";
import { VaultEditDialog } from "./vault-edit-dialog";
import { VaultManageDialog, type VaultManageIntent } from "./vault-manage-dialog";
import {
  buildVaultPath,
  expiryStatus,
  vaultCategories,
  vaultEntryEndpoints,
  vaultEntryEquipments,
  vaultExpiryLabels,
  vaultSubcategorySuggestions,
  type VaultCategory,
  type VaultEntry,
  type VaultOption,
  type VaultOptions,
  type VaultResult,
  type VaultScope,
} from "./vault-model";

type VaultPanelProps = VaultScope & { standalone?: boolean };
type VaultAccess = {
  create: boolean;
  edit: boolean;
  reveal: boolean;
  delete: boolean;
  audit: boolean;
  equipment: boolean;
  tickets: boolean;
};
type RowIntent = VaultManageIntent | "access" | "edit";
type Modal = { kind: "create" } | { kind: RowIntent | "authorizeEdit"; entry: VaultEntry };
type Filters = {
  company: VaultOption | null;
  equipment: VaultOption | null;
  category: VaultCategory | "";
  credentialType: VaultCredentialType | "";
  typeName: string;
  purpose: string;
  subcategory: string;
  tag: string;
  expiry: string;
};
const emptyFilters: Filters = {
  company: null,
  equipment: null,
  category: "",
  credentialType: "",
  typeName: "",
  purpose: "",
  subcategory: "",
  tag: "",
  expiry: "",
};
const touchIcon = "size-11 sm:size-8";

function Expiry({ date }: { date: string | null }) {
  const status = expiryStatus(date);
  const style = {
    expired: "border-destructive/40 bg-destructive/10 text-destructive",
    soon: "border-amber-700/30 bg-amber-100 text-amber-900 dark:border-amber-500/40 dark:bg-amber-950 dark:text-amber-200",
    valid:
      "border-emerald-700/30 bg-emerald-100 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950 dark:text-emerald-200",
    none: "border-border bg-muted text-muted-foreground",
  }[status];
  return (
    <div className="flex flex-wrap items-center gap-1 whitespace-nowrap">
      <Badge variant="outline" className={`rounded-sm px-1.5 text-xs font-medium ${style}`}>
        {vaultExpiryLabels[status]}
      </Badge>
      {date && (
        <time className="text-xs tabular-nums text-muted-foreground" dateTime={date}>
          {format(parseISO(date.slice(0, 10)), "dd/MM/yyyy")}
        </time>
      )}
    </div>
  );
}

function entryColumns(scope: VaultScope, canUseEquipment: boolean): ListColumn<VaultEntry>[] {
  const columns: ListColumn<VaultEntry>[] = [
    {
      key: "title",
      label: "Título",
      identifier: true,
      required: true,
      className: "min-w-36 break-words",
      cell: (entry) => <span className="text-xs font-semibold">{entry.title}</span>,
    },
    {
      key: "credential_type",
      label: "Tipo",
      disableSort: true,
      className: "min-w-28",
      cell: (entry) => <span className="text-xs">{vaultTypeLabel(entry)}</span>,
    },
    {
      key: "purpose",
      label: "Finalidade",
      disableSort: true,
      cell: (entry) => <span className="text-xs">{entry.purpose || "—"}</span>,
    },
    {
      key: "category",
      label: "Categoria",
      className: "whitespace-nowrap",
      cell: (entry) => <span className="text-xs">{vaultCategories[entry.category]}</span>,
    },
    {
      key: "subcategory",
      label: "Subcategoria",
      cell: (entry) => <span className="text-xs">{entry.subcategory || "—"}</span>,
    },
    {
      key: "expires_at",
      label: "Próxima expiração",
      cell: (entry) => <Expiry date={entry.effective_expires_at ?? entry.expires_at} />,
    },
  ];
  if (!scope.companyId)
    columns.push({
      key: "company_id",
      label: "Cliente",
      disableSort: true,
      className: "min-w-28",
      cell: (entry) => <span className="text-xs">{entry.company_name ?? "—"}</span>,
    });
  if (!scope.equipmentId && canUseEquipment)
    columns.push({
      key: "equipment_id",
      label: "Equipamentos",
      disableSort: true,
      className: "min-w-28",
      cell: (entry) => {
        const [primary, ...additional] = vaultEntryEquipments(entry);
        return (
          <span className="text-xs" title={additional.map(({ name }) => name).join(", ")}>
            {primary?.name ?? "—"}
            {additional.length > 0 && <> +{additional.length}</>}
          </span>
        );
      },
    });
  return [
    ...columns,
    {
      key: "tags",
      label: "Tags",
      disableSort: true,
      cell: (entry) => (
        <span className="text-xs text-muted-foreground">{entry.tags.join(", ") || "—"}</span>
      ),
    },
    {
      key: "address",
      label: "Endereços e portas",
      disableSort: true,
      cell: (entry) => {
        const endpoints = vaultEntryEndpoints(entry).map(({ label, address, port }) =>
          [label, address, port == null ? null : `Porta ${port}`].filter(Boolean).join(" · "),
        );
        return (
          <span
            className="block max-w-64 truncate text-xs"
            title={endpoints.join("\n") || undefined}
          >
            {endpoints.join(" / ") || "—"}
          </span>
        );
      },
    },
    {
      key: "port",
      label: "Portas",
      disableSort: true,
      className: "text-right",
      cell: (entry) => (
        <span className="text-xs tabular-nums">
          {vaultEntryEndpoints(entry)
            .flatMap(({ port }) => port ?? [])
            .join(", ") || "—"}
        </span>
      ),
    },
    {
      key: "updated_at",
      label: "Atualização",
      className: "whitespace-nowrap",
      cell: (entry) => (
        <time className="text-xs tabular-nums" dateTime={entry.updated_at}>
          {format(parseISO(entry.updated_at), "dd/MM/yyyy HH:mm")}
        </time>
      ),
    },
  ];
}

function EntryActions({
  entry,
  permissions,
  mobile = false,
  open,
  onOpen,
}: {
  entry: VaultEntry;
  permissions: VaultAccess;
  mobile?: boolean;
  open: boolean;
  onOpen: (kind: RowIntent, entry: VaultEntry, trigger: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  const contextActions = permissions.edit || permissions.delete;
  const showMenu = mobile || contextActions;
  function choose(kind: RowIntent) {
    openingDialog.current = true;
    onOpen(kind, entry, trigger.current);
  }
  return (
    <div className="flex items-center">
      {!mobile && (
        <>
          <Button
            variant="ghost"
            type="button"
            size="icon"
            className={touchIcon}
            aria-label={`Visualizar ${entry.title}`}
            disabled={open}
            onClick={(event) => onOpen("access", entry, event.currentTarget)}
          >
            <Eye aria-hidden="true" />
          </Button>
          {permissions.edit && (
            <Button
              variant="ghost"
              type="button"
              size="icon"
              className={touchIcon}
              aria-label={`Editar ${entry.title}`}
              disabled={open}
              onClick={(event) => onOpen("edit", entry, event.currentTarget)}
            >
              <Pencil aria-hidden="true" />
            </Button>
          )}
        </>
      )}
      {showMenu && (
        <DropdownMenu
          modal={false}
          onOpenChange={(next) => {
            if (next) openingDialog.current = false;
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button
              ref={trigger}
              variant="ghost"
              type="button"
              size="icon"
              className={touchIcon}
              aria-label={`Mais ações para ${entry.title}`}
              aria-haspopup="menu"
              disabled={open}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="motion-reduce:animate-none"
            onCloseAutoFocus={(event) => {
              if (openingDialog.current || open) event.preventDefault();
            }}
          >
            {mobile && (
              <DropdownMenuItem className="min-h-11 sm:min-h-8" onSelect={() => choose("access")}>
                <Eye aria-hidden="true" />
                Visualizar
              </DropdownMenuItem>
            )}
            {mobile && permissions.edit && (
              <DropdownMenuItem className="min-h-11 sm:min-h-8" onSelect={() => choose("edit")}>
                <Pencil aria-hidden="true" />
                Editar
              </DropdownMenuItem>
            )}
            {permissions.edit && entry.equipment_id && (
              <DropdownMenuItem className="min-h-11 sm:min-h-8" onSelect={() => choose("detach")}>
                <Unlink2 aria-hidden="true" />
                Desvincular equipamento
              </DropdownMenuItem>
            )}
            {permissions.edit && (
              <DropdownMenuItem className="min-h-11 sm:min-h-8" onSelect={() => choose("transfer")}>
                <ArrowLeftRight aria-hidden="true" />
                Transferir para outro cliente
              </DropdownMenuItem>
            )}
            {permissions.delete && (
              <>
                {(permissions.edit || mobile) && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  className="min-h-11 text-destructive focus:text-destructive sm:min-h-8"
                  onSelect={() => choose("delete")}
                >
                  <Trash2 aria-hidden="true" />
                  Excluir
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function FilterBar({
  search,
  setSearch,
  filters,
  setFilters,
  scope,
  queryScope,
  canUseEquipment,
  clear,
}: {
  search: string;
  setSearch: (value: string) => void;
  filters: Filters;
  setFilters: (value: Filters) => void;
  scope: VaultScope;
  queryScope: readonly string[];
  canUseEquipment: boolean;
  clear: () => void;
}) {
  const id = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const optionsCount = Object.values(filters).filter(Boolean).length;
  const count = optionsCount + Number(!!search.trim());
  const companyId = scope.companyId ?? filters.company?.id;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[min(14rem,100%)] max-w-80 flex-1">
        <Label className="sr-only" htmlFor={`${id}-search`}>
          Buscar credenciais por título, finalidade, identificação do tipo ou endereço
        </Label>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={`${id}-search`}
          ref={searchRef}
          className="h-11 pl-9 pr-12 text-sm sm:h-8 sm:pr-9"
          placeholder="Buscar título, finalidade ou endereço…"
          value={search}
          maxLength={160}
          onChange={(event) => setSearch(event.target.value)}
        />
        {search && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={`absolute right-0 top-0 ${touchIcon}`}
            aria-label="Limpar busca"
            onClick={() => {
              setSearch("");
              searchRef.current?.focus();
            }}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" size="sm" className={vaultButtonClass}>
            <ListFilter aria-hidden="true" />
            {optionsCount ? `Filtros (${optionsCount})` : "Filtros"}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="grid max-h-[calc(100dvh-5rem)] w-[min(22rem,calc(100vw-2rem))] gap-3 overflow-y-auto motion-reduce:animate-none"
        >
          {!scope.companyId && !scope.ticketId && !scope.equipmentId && (
            <VaultOptionSelect
              kind="companies"
              label="Cliente"
              emptyLabel="Todos os clientes"
              value={filters.company}
              onChange={(company) => setFilters({ ...filters, company, equipment: null })}
              queryScope={queryScope}
            />
          )}
          {!scope.equipmentId && canUseEquipment && (
            <VaultOptionSelect
              key={companyId}
              kind="equipments"
              label="Equipamento"
              emptyLabel={companyId ? "Todos os equipamentos" : "Selecione o cliente primeiro"}
              value={filters.equipment}
              onChange={(equipment) => setFilters({ ...filters, equipment })}
              companyId={companyId}
              ticketId={scope.ticketId}
              queryScope={queryScope}
            />
          )}
          <div className="grid gap-2">
            <Label htmlFor={`${id}-credential-type`}>Tipo de credencial</Label>
            <Select
              value={filters.credentialType || "all"}
              onValueChange={(value) =>
                setFilters({
                  ...filters,
                  typeName: "",
                  credentialType: value === "all" ? "" : (value as VaultCredentialType),
                })
              }
            >
              <SelectTrigger id={`${id}-credential-type`} className="h-11 sm:h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent aria-label="Selecionar tipo de credencial">
                <SelectItem value="all">Todos os tipos</SelectItem>
                {Object.entries(vaultCredentialTypes).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {filters.credentialType === "custom" && (
            <div className="grid gap-2">
              <Label htmlFor={`${id}-type-name`}>Nome do tipo personalizado</Label>
              <Input
                id={`${id}-type-name`}
                className="h-11 text-sm sm:h-9"
                maxLength={80}
                value={filters.typeName}
                onChange={(event) => setFilters({ ...filters, typeName: event.target.value })}
              />
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor={`${id}-purpose`}>Finalidade</Label>
            <Input
              id={`${id}-purpose`}
              className="h-11 text-sm sm:h-9"
              maxLength={160}
              value={filters.purpose}
              onChange={(event) => setFilters({ ...filters, purpose: event.target.value })}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-category`}>Categoria</Label>
            <Select
              value={filters.category || "all"}
              onValueChange={(value) =>
                setFilters({
                  ...filters,
                  category: value === "all" ? "" : (value as VaultCategory),
                  subcategory: "",
                })
              }
            >
              <SelectTrigger id={`${id}-category`} className="h-11 sm:h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas as categorias</SelectItem>
                {Object.entries(vaultCategories).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-subcategory`}>Subcategoria</Label>
            <Input
              id={`${id}-subcategory`}
              className="h-11 text-sm sm:h-9"
              maxLength={80}
              list={filters.category ? `${id}-subcategories` : undefined}
              value={filters.subcategory}
              onChange={(event) => setFilters({ ...filters, subcategory: event.target.value })}
            />
            {filters.category && (
              <datalist id={`${id}-subcategories`}>
                {vaultSubcategorySuggestions[filters.category].map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-expiry`}>Expiração</Label>
            <Select
              value={filters.expiry || "all"}
              onValueChange={(value) =>
                setFilters({ ...filters, expiry: value === "all" ? "" : value })
              }
            >
              <SelectTrigger id={`${id}-expiry`} className="h-11 sm:h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os prazos</SelectItem>
                {Object.entries(vaultExpiryLabels).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-tag`}>Tag</Label>
            <Input
              id={`${id}-tag`}
              className="h-11 text-sm sm:h-8"
              value={filters.tag}
              maxLength={40}
              onChange={(event) => setFilters({ ...filters, tag: event.target.value })}
            />
          </div>
        </PopoverContent>
      </Popover>
      {count > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={vaultButtonClass}
          onClick={clear}
        >
          Limpar filtros ({count})
        </Button>
      )}
    </div>
  );
}

export function VaultPanel({ standalone = false, ...scope }: VaultPanelProps) {
  const auth = useAuth();
  const permissions = usePermissions();
  if (auth.loading || permissions.loading)
    return <LoadingState label="Verificando acesso ao cofre…" />;
  if (!auth.user || !canViewPasswordVault(permissions.has, scope)) {
    return (
      <div className="grid gap-4">
        {standalone && <PageHeader title="Cofre de Senhas" icon={LockKeyhole} />}
        <EmptyState
          title="Sem acesso ao cofre"
          description="Solicite a um administrador acesso ao cofre e aos cadastros vinculados."
        />
      </div>
    );
  }
  const access: VaultAccess = {
    create: permissions.has("cofre_senhas", "create"),
    edit: permissions.has("cofre_senhas", "edit"),
    reveal: permissions.has("cofre_senhas", "reveal"),
    delete: permissions.has("cofre_senhas", "delete"),
    audit: permissions.has("cofre_senhas", "audit"),
    equipment: permissions.has("equipamentos", "view"),
    tickets: permissions.has("tickets", "view"),
  };
  const queryScope = [
    "password-vault",
    auth.user.tenantId,
    auth.user.id,
    access.equipment ? "equipamentos" : "sem-equipamentos",
    access.tickets ? "tickets" : "sem-tickets",
  ];
  return (
    <ReadOnlyProvider readOnly={false}>
      <VaultPanelContent
        key={JSON.stringify([scope, access])}
        scope={scope}
        standalone={standalone}
        permissions={access}
        queryScope={queryScope}
      />
    </ReadOnlyProvider>
  );
}

function VaultPanelContent({
  scope,
  standalone,
  permissions,
  queryScope,
}: {
  scope: VaultScope;
  standalone: boolean;
  permissions: VaultAccess;
  queryScope: readonly string[];
}) {
  const client = useQueryClient();
  const id = useId();
  const mobile = useIsMobile();
  const scoped = Boolean(scope.companyId || scope.equipmentId || scope.ticketId);
  const listKey = scope.equipmentId
    ? "vault-equipment"
    : scope.ticketId
      ? "vault-ticket"
      : scope.companyId
        ? "vault-company"
        : "vault-central";
  const savedPageSize = useSavedTablePageSize(listKey);
  const [pageSize, setPageSize] = useState<number>(savedPageSize);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [showAudit, setShowAudit] = useState(false);
  const [modal, setModal] = useState<Modal | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const handingOffToEditor = useRef(false);
  const section = useRef<HTMLElement>(null);
  const debouncedSearch = useVaultSearch(search);
  const debouncedTag = useVaultSearch(filters.tag);
  const debouncedSubcategory = useVaultSearch(filters.subcategory);
  const debouncedPurpose = useVaultSearch(filters.purpose);
  const debouncedTypeName = useVaultSearch(filters.typeName);
  const searchPending =
    search.trim() !== debouncedSearch ||
    filters.tag.trim() !== debouncedTag ||
    filters.subcategory.trim() !== debouncedSubcategory ||
    filters.purpose.trim() !== debouncedPurpose ||
    filters.typeName.trim() !== debouncedTypeName;
  const filtersActive = Boolean(search.trim() || Object.values(filters).some(Boolean));
  const parameters = {
    companyId: scope.companyId ?? filters.company?.id,
    equipmentId: scope.equipmentId ?? filters.equipment?.id,
    ticketId: scope.ticketId,
    search: debouncedSearch,
    category: filters.category,
    credentialType: filters.credentialType,
    typeName: debouncedTypeName,
    purpose: debouncedPurpose,
    subcategory: debouncedSubcategory,
    tag: debouncedTag,
    expiry: filters.expiry,
    sort: sort?.key,
    direction: sort?.dir,
    page,
    pageSize,
  };
  const entries = useQuery({
    queryKey: [...queryScope, "entries", parameters],
    queryFn: () =>
      backendClient.get<VaultResult<VaultEntry>>(buildVaultPath("/vault/entries", parameters)),
    enabled: !showAudit && !searchPending,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const context = useQuery({
    queryKey: [...queryScope, "options", scope],
    queryFn: () => backendClient.get<VaultOptions>(buildVaultPath("/vault/options", scope)),
    enabled: scoped,
    staleTime: 30_000,
    retry: false,
  });
  const company = context.data?.companies[0];
  const equipment = scope.equipmentId ? context.data?.equipments[0] : undefined;
  const effectiveScope = { ...scope, companyId: scope.companyId ?? company?.id };
  const pageCount = Math.max(1, Math.ceil((entries.data?.total ?? 0) / pageSize));

  useEffect(() => {
    if (!entries.data || entries.isPlaceholderData) return;
    const validPage = Math.min(entries.data.page, pageCount);
    if (validPage !== page) setPage(validPage);
  }, [entries.data, entries.isPlaceholderData, page, pageCount]);

  function closeModal() {
    setModal(null);
  }
  function refresh() {
    void client.invalidateQueries({ queryKey: queryScope.slice(0, 3) });
  }
  function success(message: string) {
    closeModal();
    refresh();
    toast.success(message);
  }
  function restoreFocus(event: Event) {
    event.preventDefault();
    const element = origin.current;
    if (element?.isConnected) element.focus();
    else section.current?.focus();
  }
  function openCreate(event?: MouseEvent<HTMLButtonElement>) {
    origin.current = event?.currentTarget ?? null;
    setModal({ kind: "create" });
  }
  function openEntry(kind: RowIntent, entry: VaultEntry, trigger: HTMLButtonElement | null) {
    origin.current = trigger;
    setModal({ kind: kind === "edit" ? "authorizeEdit" : kind, entry });
  }
  function clearFilters() {
    setFilters(emptyFilters);
    setSearch("");
    setPage(1);
  }

  const canCreate =
    permissions.create && (!scoped || !!effectiveScope.companyId) && !context.isError;
  const actions = (
    <>
      {standalone && permissions.audit && (!scoped || effectiveScope.companyId) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={vaultButtonClass}
          disabled={!!modal}
          onClick={() => setShowAudit(!showAudit)}
        >
          {showAudit ? <LockKeyhole aria-hidden="true" /> : <ClipboardList aria-hidden="true" />}
          {showAudit ? "Credenciais" : "Auditoria"}
        </Button>
      )}
      {canCreate && !showAudit && (
        <Button
          type="button"
          size="sm"
          className={vaultButtonClass}
          onClick={openCreate}
          disabled={!!modal}
        >
          <Plus aria-hidden="true" />
          Nova credencial
        </Button>
      )}
    </>
  );
  const displayed = entries.data;
  const listBusy = entries.isFetching || searchPending;
  const modalProps = {
    onClose: closeModal,
    restoreFocus,
    onSuccess: success,
    onRefresh: refresh,
    queryScope,
  };
  const noScopeAccess =
    entries.error instanceof Error && /acesso.*não permitido/i.test(entries.error.message);
  const toolbar = (
    <FilterBar
      search={search}
      setSearch={(next) => {
        setSearch(next);
        setPage(1);
      }}
      filters={filters}
      setFilters={(next) => {
        setFilters(next);
        setPage(1);
      }}
      scope={effectiveScope}
      queryScope={queryScope}
      canUseEquipment={permissions.equipment}
      clear={clearFilters}
    />
  );

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-labelledby={id}
      className="grid min-w-0 gap-4 outline-none"
    >
      {standalone ? (
        <PageHeader
          title="Cofre de Senhas"
          titleId={id}
          icon={LockKeyhole}
          actions={actions}
          subtitle={
            showAudit
              ? "Histórico de operações do cofre."
              : scope.ticketId
                ? "Credenciais do cliente deste ticket."
                : undefined
          }
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={id} className="text-xl font-semibold tracking-tight">
            Credenciais
          </h2>
          {actions}
        </div>
      )}
      {showAudit ? (
        <VaultAudit
          listKey={`${listKey}-audit`}
          queryScope={queryScope}
          companyId={effectiveScope.companyId}
          canViewEquipment={permissions.equipment}
          canViewTickets={permissions.tickets}
        />
      ) : (
        <Card className="min-w-0 p-3">
          {entries.isPending ? (
            <LoadingState label="Carregando credenciais…" />
          ) : entries.isError ? (
            <div className="grid gap-3">
              {toolbar}
              {noScopeAccess ? (
                <EmptyState
                  title="Sem acesso a este contexto"
                  description="Solicite acesso ao cliente, ao equipamento ou ao ticket associado."
                />
              ) : (
                <ErrorState
                  title="Não foi possível consultar as credenciais"
                  description="Tente carregar a listagem novamente."
                  action={{ label: "Tentar novamente", onClick: () => void entries.refetch() }}
                />
              )}
            </div>
          ) : (
            displayed && (
              <>
                {listBusy && displayed.items.length > 0 && (
                  <p role="status" className="mb-2 text-xs text-muted-foreground">
                    Atualizando credenciais…
                  </p>
                )}
                <ConfigurableTable
                  listKey={listKey}
                  tableLabel="Credenciais"
                  toolbar={toolbar}
                  toolbarClassName="basis-full lg:basis-56"
                  columns={entryColumns(effectiveScope, permissions.equipment)}
                  defaultColumns={[
                    "title",
                    "credential_type",
                    "purpose",
                    "category",
                    "subcategory",
                    "company_id",
                    "equipment_id",
                    "expires_at",
                  ]
                    .filter((key) => key !== "company_id" || !effectiveScope.companyId)
                    .filter(
                      (key) =>
                        key !== "equipment_id" || (!scope.equipmentId && permissions.equipment),
                    )}
                  rows={displayed.items}
                  rowKey={(entry) => entry.id}
                  rowActions={(entry) => (
                    <EntryActions
                      entry={entry}
                      permissions={permissions}
                      mobile={mobile}
                      onOpen={openEntry}
                      open={!!modal}
                    />
                  )}
                  emptyState={
                    listBusy ? (
                      <LoadingState label="Atualizando credenciais…" />
                    ) : (
                      <EmptyState
                        title={
                          filtersActive
                            ? "Nenhuma credencial corresponde aos filtros"
                            : "Nenhuma credencial cadastrada"
                        }
                        description={
                          filtersActive
                            ? "Ajuste a busca ou limpe os filtros para consultar outras credenciais."
                            : "As credenciais cadastradas para este contexto aparecerão aqui."
                        }
                        action={
                          filtersActive
                            ? { label: "Limpar filtros", onClick: clearFilters }
                            : canCreate && !modal
                              ? {
                                  label: "Cadastrar primeira credencial",
                                  onClick: () => openCreate(),
                                }
                              : undefined
                        }
                      />
                    )
                  }
                  remote={{
                    page: displayed.page,
                    pageSize: displayed.pageSize,
                    requestedPageSize: pageSize,
                    total: displayed.total,
                    sort,
                    busy: listBusy,
                    onPageChange: setPage,
                    onPageSizeChange: (size) => {
                      setPageSize(size);
                      setPage(1);
                    },
                    onSortChange: (next) => {
                      setSort(next);
                      setPage(1);
                    },
                  }}
                />
              </>
            )
          )}
        </Card>
      )}
      {(modal?.kind === "access" || modal?.kind === "authorizeEdit") && (
        <VaultAccessDialog
          entry={modal.entry}
          allowReveal={modal.kind === "access" && permissions.reveal}
          ticketId={scope.ticketId}
          equipmentId={scope.equipmentId}
          onClose={closeModal}
          restoreFocus={(event) => {
            if (handingOffToEditor.current) {
              handingOffToEditor.current = false;
              event.preventDefault();
            } else restoreFocus(event);
          }}
          onActivity={refresh}
          onAuthorizedForEdit={
            modal.kind === "authorizeEdit"
              ? (entry) => {
                  handingOffToEditor.current = true;
                  setModal({ kind: "edit", entry });
                }
              : undefined
          }
        />
      )}
      {modal && (modal.kind === "create" || modal.kind === "edit") && (
        <VaultEditDialog
          {...modalProps}
          entry={modal.kind === "edit" ? modal.entry : undefined}
          scope={effectiveScope}
          contextLabels={{ company: company?.name, equipment: equipment?.name }}
          canUseEquipment={permissions.equipment}
        />
      )}
      {modal &&
        (modal.kind === "delete" || modal.kind === "detach" || modal.kind === "transfer") && (
          <VaultManageDialog
            {...modalProps}
            entry={modal.entry}
            intent={modal.kind}
            ticketId={scope.ticketId}
            equipmentId={scope.equipmentId ?? filters.equipment?.id}
            canUseEquipment={permissions.equipment}
          />
        )}
    </section>
  );
}
