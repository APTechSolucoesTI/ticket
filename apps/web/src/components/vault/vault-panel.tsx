import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import {
  ArrowLeftRight,
  ClipboardList,
  Ellipsis,
  Eye,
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
  PaginationControls,
  type ListColumn,
  type SortState,
} from "@/components/configurable-table";
import { EmptyState, ErrorState, LoadingState } from "@/components/data-state";
import { PageHeader } from "@/components/empty-stub";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { useSavedTablePageSize } from "@/hooks/use-column-preferences";
import { useAuth } from "@/lib/auth";
import { backendClient } from "@/lib/backend-client";
import { useVaultSearch } from "./use-vault-action";
import { canViewPasswordVault } from "@/lib/permission-catalog";
import { ReadOnlyProvider } from "@/lib/permission-ui";
import { usePermissions } from "@/lib/use-permissions";
import { VaultAccessDialog } from "./vault-access-dialog";
import { VaultAudit } from "./vault-audit";
import { VaultOptionSelect, vaultButtonClass, vaultSelectClass } from "./vault-controls";
import { VaultEditDialog } from "./vault-edit-dialog";
import { VaultManageDialog, type VaultManageIntent } from "./vault-manage-dialog";
import {
  buildVaultPath,
  expiryStatus,
  vaultCategories,
  vaultExpiryLabels,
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
type Modal = { kind: "create" } | { kind: RowIntent; entry: VaultEntry };
type Filters = {
  company: VaultOption | null;
  equipment: VaultOption | null;
  category: string;
  tag: string;
  expiry: string;
};
const emptyFilters: Filters = { company: null, equipment: null, category: "", tag: "", expiry: "" };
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
      key: "category",
      label: "Categoria",
      className: "whitespace-nowrap",
      cell: (entry) => <span className="text-xs">{vaultCategories[entry.category]}</span>,
    },
    { key: "expires_at", label: "Expiração", cell: (entry) => <Expiry date={entry.expires_at} /> },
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
      label: "Equipamento",
      disableSort: true,
      className: "min-w-28",
      cell: (entry) => <span className="text-xs">{entry.equipment_name ?? "—"}</span>,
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
      label: "Endereço",
      disableSort: true,
      cell: (entry) => <span className="break-all text-xs">{entry.address || "—"}</span>,
    },
    {
      key: "port",
      label: "Porta",
      disableSort: true,
      className: "text-right",
      cell: (entry) => <span className="text-xs tabular-nums">{entry.port ?? "—"}</span>,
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
    <>
      {!mobile && (
        <>
          <Button
            variant="ghost"
            type="button"
            size="icon"
            className={touchIcon}
            aria-label={`Visualizar ${entry.title}`}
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
    </>
  );
}

function FilterBar({
  title,
  setTitle,
  filters,
  setFilters,
  scope,
  queryScope,
  canUseEquipment,
  clear,
}: {
  title: string;
  setTitle: (value: string) => void;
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
  const count = optionsCount + Number(!!title.trim());
  const companyId = scope.companyId ?? filters.company?.id;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:max-w-80">
        <Label className="sr-only" htmlFor={`${id}-title`}>
          Buscar credenciais por título
        </Label>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={`${id}-title`}
          ref={searchRef}
          className="h-11 pl-9 pr-12 text-sm sm:h-8 sm:pr-9"
          placeholder="Buscar pelo título da credencial…"
          value={title}
          maxLength={160}
          onChange={(event) => setTitle(event.target.value)}
        />
        {title && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={`absolute right-0 top-0 ${touchIcon}`}
            aria-label="Limpar busca"
            onClick={() => {
              setTitle("");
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
            <Label htmlFor={`${id}-category`}>Categoria</Label>
            <select
              id={`${id}-category`}
              className={vaultSelectClass}
              value={filters.category}
              onChange={(event) => setFilters({ ...filters, category: event.target.value })}
            >
              <option value="">Todas as categorias</option>
              {Object.entries(vaultCategories).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-expiry`}>Expiração</Label>
            <select
              id={`${id}-expiry`}
              className={vaultSelectClass}
              value={filters.expiry}
              onChange={(event) => setFilters({ ...filters, expiry: event.target.value })}
            >
              <option value="">Todos os prazos</option>
              {Object.entries(vaultExpiryLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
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
  const [title, setTitle] = useState("");
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [showAudit, setShowAudit] = useState(false);
  const [modal, setModal] = useState<Modal | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const section = useRef<HTMLElement>(null);
  const debouncedTitle = useVaultSearch(title);
  const debouncedTag = useVaultSearch(filters.tag);
  const searchPending = title.trim() !== debouncedTitle || filters.tag.trim() !== debouncedTag;
  const filtersActive = Boolean(title.trim() || Object.values(filters).some(Boolean));
  const parameters = {
    companyId: scope.companyId ?? filters.company?.id,
    equipmentId: scope.equipmentId ?? filters.equipment?.id,
    ticketId: scope.ticketId,
    title: debouncedTitle,
    category: filters.category,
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
    setModal({ kind, entry });
  }
  function clearFilters() {
    setFilters(emptyFilters);
    setTitle("");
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
          onClick={() => {
            closeModal();
            setShowAudit(!showAudit);
          }}
        >
          {showAudit ? <LockKeyhole aria-hidden="true" /> : <ClipboardList aria-hidden="true" />}
          {showAudit ? "Credenciais" : "Auditoria"}
        </Button>
      )}
      {canCreate && !showAudit && (
        <Button type="button" className={vaultButtonClass} onClick={openCreate}>
          <Plus aria-hidden="true" />
          Nova credencial
        </Button>
      )}
    </>
  );
  const displayed = entries.data;
  const modalProps = {
    onClose: closeModal,
    restoreFocus,
    onSuccess: success,
    onRefresh: refresh,
    queryScope,
  };
  const noScopeAccess =
    entries.error instanceof Error && /acesso.*não permitido/i.test(entries.error.message);

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-labelledby={id}
      className="grid min-w-0 gap-4 outline-none [&_h1]:text-3xl [&_h1]:leading-9 [&_h1]:font-bold [&_h1]:tracking-tight"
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
          queryScope={queryScope}
          companyId={effectiveScope.companyId}
          canViewEquipment={permissions.equipment}
          canViewTickets={permissions.tickets}
        />
      ) : (
        <>
          <FilterBar
            title={title}
            setTitle={(next) => {
              setTitle(next);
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
          {entries.isPending ? (
            <LoadingState label="Carregando credenciais…" />
          ) : entries.isError ? (
            noScopeAccess ? (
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
            )
          ) : (
            displayed && (
              <>
                {(entries.isFetching || searchPending) && (
                  <p role="status" className="text-xs text-muted-foreground">
                    Atualizando credenciais…
                  </p>
                )}
                {displayed.items.length ? (
                  <>
                    <div className="md:hidden">
                      <PaginationControls
                        page={displayed.page}
                        pageSize={displayed.pageSize}
                        pageCount={Math.max(1, Math.ceil(displayed.total / displayed.pageSize))}
                        total={displayed.total}
                        onPageChange={setPage}
                        busy={entries.isFetching || searchPending}
                      />
                      <ul className="mt-2 grid gap-2" aria-label="Credenciais">
                        {displayed.items.map((entry) => (
                          <li
                            key={entry.id}
                            className="grid gap-2 rounded-lg border bg-card p-3 text-card-foreground"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <h3 className="break-words text-sm font-semibold tracking-tight">
                                  {entry.title}
                                </h3>
                                <p className="break-words text-xs text-muted-foreground">
                                  {[
                                    vaultCategories[entry.category],
                                    !scope.companyId && entry.company_name,
                                    !scope.equipmentId && entry.equipment_name,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              </div>
                              <EntryActions
                                entry={entry}
                                permissions={permissions}
                                mobile
                                onOpen={openEntry}
                                open={!!modal}
                              />
                            </div>
                            <Expiry date={entry.expires_at} />
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="hidden md:block">
                      <ConfigurableTable
                        listKey={listKey}
                        columns={entryColumns(effectiveScope, permissions.equipment)}
                        defaultColumns={[
                          "title",
                          "category",
                          "company_id",
                          "equipment_id",
                          "expires_at",
                        ]
                          .filter((key) => key !== "company_id" || !effectiveScope.companyId)
                          .filter(
                            (key) =>
                              key !== "equipment_id" ||
                              (!scope.equipmentId && permissions.equipment),
                          )}
                        rows={displayed.items}
                        rowKey={(entry) => entry.id}
                        rowActions={(entry) => (
                          <EntryActions
                            entry={entry}
                            permissions={permissions}
                            onOpen={openEntry}
                            open={!!modal}
                          />
                        )}
                        remote={{
                          page: displayed.page,
                          pageSize: displayed.pageSize,
                          requestedPageSize: pageSize,
                          total: displayed.total,
                          sort,
                          busy: entries.isFetching || searchPending,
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
                    </div>
                  </>
                ) : (
                  !entries.isFetching &&
                  !searchPending && (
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
                          : canCreate
                            ? {
                                label: "Cadastrar primeira credencial",
                                onClick: () => openCreate(),
                              }
                            : undefined
                      }
                    />
                  )
                )}
              </>
            )
          )}
        </>
      )}
      {modal?.kind === "access" && (
        <VaultAccessDialog
          entry={modal.entry}
          allowReveal={permissions.reveal}
          ticketId={scope.ticketId}
          onClose={closeModal}
          restoreFocus={restoreFocus}
          onActivity={refresh}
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
            canUseEquipment={permissions.equipment}
          />
        )}
    </section>
  );
}
