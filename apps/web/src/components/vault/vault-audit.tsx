import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { ListFilter } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { z } from "zod";
import { ConfigurableTable, type ListColumn } from "@/components/configurable-table";
import { EmptyState, ErrorState, LoadingState } from "@/components/data-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSavedTablePageSize } from "@/hooks/use-column-preferences";
import { backendClient } from "@/lib/backend-client";
import { vaultButtonClass, vaultInputClass } from "./vault-controls";
import { buildVaultPath, vaultFieldLabels, type VaultResult } from "./vault-model";
import type { VaultFieldEvent } from "./vault-credential-types";

type VaultAuditEvent = {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  entry_id: string | null;
  company_id: string | null;
  destination_company_id: string | null;
  equipment_id: string | null;
  ticket_id: string | null;
  action: string;
  attempted_action: string | null;
  changed_fields: string[];
  protected_field_events?: VaultFieldEvent[];
  created_at: string;
};

const actions: Record<string, string> = {
  create: "Criação",
  edit: "Edição",
  reveal: "Revelação",
  copy: "Solicitação de cópia",
  delete: "Exclusão",
  detach: "Desvínculo",
  transfer: "Transferência",
  denied: "Acesso negado",
  rotate: "Rotação de chave",
  list: "Listagem",
  detail: "Consulta",
  options: "Consulta de vínculos",
  audit: "Consulta de auditoria",
};

const fields: Record<string, string> = {
  ...vaultFieldLabels,
  title: "Título",
  category: "Categoria",
  subcategory: "Subcategoria",
  endpoints: "Endereços e portas",
  address: "Endereço",
  port: "Porta",
  tags: "Tags",
  expires_at: "Expiração",
  equipment_id: "Equipamento",
  equipment_ids: "Equipamentos vinculados",
  company_id: "Cliente",
  credential_type: "Tipo de credencial",
  type_label: "Nome do tipo personalizado",
  purpose: "Finalidade",
  attributes: "Identificação do tipo",
  custom_fields: "Campos protegidos",
  attachments: "Anexos",
};

const fieldActions: Record<VaultFieldEvent["action"], string> = {
  added: "Cadastrado",
  rotated: "Valor atualizado",
  removed: "Removido",
  reveal: "Revelado",
  copy: "Cópia solicitada",
};

function AuditRefs({
  event,
  canViewEquipment,
  canViewTickets,
}: {
  event: VaultAuditEvent;
  canViewEquipment: boolean;
  canViewTickets: boolean;
}) {
  const references = [
    ["Credencial", event.entry_id],
    ["Cliente", event.company_id],
    ["Destino", event.destination_company_id],
    ["Equipamento", canViewEquipment ? event.equipment_id : null],
    ["Ticket", canViewTickets ? event.ticket_id : null],
  ].filter(([, value]) => value);
  if (!references.length) return "—";
  return (
    <dl className="space-y-1">
      {references.map(([name, value]) => (
        <div key={name} className="grid gap-1 lg:grid-cols-[5rem_1fr]">
          <dt>{name}</dt>
          <dd className="font-mono text-xs">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const auditFilters = z.object({
  company: z.union([z.literal(""), z.uuid()]),
  entry: z.union([z.literal(""), z.uuid()]),
});

export function VaultAudit({
  listKey,
  queryScope,
  companyId,
  canViewEquipment,
  canViewTickets,
}: {
  listKey: string;
  queryScope: readonly string[];
  companyId?: string;
  canViewEquipment: boolean;
  canViewTickets: boolean;
}) {
  const id = useId();
  const savedPageSize = useSavedTablePageSize(listKey);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(savedPageSize);
  const [draft, setDraft] = useState({ company: "", entry: "" });
  const [filters, setFilters] = useState(draft);
  const [error, setError] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const parameters = {
    page,
    pageSize,
    companyId: companyId ?? filters.company,
    entryId: filters.entry,
  };
  const audit = useQuery({
    queryKey: [...queryScope, "audit", parameters],
    queryFn: () =>
      backendClient.get<VaultResult<VaultAuditEvent>>(buildVaultPath("/vault/audit", parameters)),
    placeholderData: keepPreviousData,
    retry: false,
  });

  useEffect(() => {
    if (!audit.data || audit.isPlaceholderData) return;
    const lastPage = Math.max(1, Math.ceil(audit.data.total / audit.data.pageSize));
    const validPage = Math.min(audit.data.page, lastPage);
    if (validPage !== page) setPage(validPage);
  }, [audit.data, audit.isPlaceholderData, page]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = auditFilters.safeParse({
      company: draft.company.trim(),
      entry: draft.entry.trim(),
    });
    setError(!next.success);
    if (!next.success) return;
    setFilters(next.data);
    setPage(1);
    setFiltersOpen(false);
  }

  function clear() {
    const empty = { company: "", entry: "" };
    setDraft(empty);
    setFilters(empty);
    setError(false);
    setPage(1);
  }

  const columns: ListColumn<VaultAuditEvent>[] = [
    {
      key: "created_at",
      label: "Data e hora",
      identifier: true,
      className: "whitespace-nowrap tabular-nums",
      cell: (event) => (
        <time dateTime={event.created_at}>
          {format(parseISO(event.created_at), "dd/MM/yyyy HH:mm xxx")}
        </time>
      ),
    },
    {
      key: "actor",
      label: "Ator",
      cell: (event) => event.actor_name || event.actor_id || "—",
    },
    {
      key: "action",
      label: "Ação",
      identifier: true,
      cell: (event) => (
        <>
          <span className="font-medium">{actions[event.action] ?? "Operação do cofre"}</span>
          {event.attempted_action && (
            <p className="text-muted-foreground">
              {actions[event.attempted_action] ?? "Operação do cofre"}
            </p>
          )}
        </>
      ),
    },
    {
      key: "references",
      label: "Referências",
      cell: (event) => (
        <AuditRefs
          event={event}
          canViewEquipment={canViewEquipment}
          canViewTickets={canViewTickets}
        />
      ),
    },
    {
      key: "changed_fields",
      label: "Campos alterados",
      cell: (event) =>
        [
          ...event.changed_fields
            .filter((field) => field !== "custom_fields" || !event.protected_field_events?.length)
            .map((field) => fields[field] ?? field),
          ...(event.protected_field_events ?? []).map(
            ({ label, action }) => `${label} (${fieldActions[action]})`,
          ),
        ].join(", ") || "—",
    },
  ];
  // The audit endpoint always returns events in reverse chronological order.
  const activeFilterCount = Number(Boolean(filters.company)) + Number(Boolean(filters.entry));
  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="outline" className={vaultButtonClass}>
            <ListFilter aria-hidden="true" />
            {activeFilterCount ? `Filtros (${activeFilterCount})` : "Filtros"}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[min(22rem,calc(100vw-2rem))] motion-reduce:animate-none"
        >
          <form onSubmit={apply} className="grid gap-3">
            {!companyId && (
              <div className="grid gap-2">
                <Label htmlFor={`${id}-company`}>ID do cliente</Label>
                <Input
                  id={`${id}-company`}
                  className={vaultInputClass}
                  maxLength={36}
                  spellCheck={false}
                  value={draft.company}
                  onChange={(event) => setDraft({ ...draft, company: event.target.value })}
                />
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor={`${id}-entry`}>ID da credencial</Label>
              <Input
                id={`${id}-entry`}
                className={vaultInputClass}
                maxLength={36}
                spellCheck={false}
                value={draft.entry}
                onChange={(event) => setDraft({ ...draft, entry: event.target.value })}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                Confira o formato dos identificadores informados.
              </p>
            )}
            <Button type="submit" size="sm" className={`justify-self-end ${vaultButtonClass}`}>
              Aplicar filtros
            </Button>
          </form>
        </PopoverContent>
      </Popover>
      {(activeFilterCount > 0 || error) && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={vaultButtonClass}
          onClick={clear}
        >
          Limpar filtros
        </Button>
      )}
    </div>
  );

  return (
    <section className="min-w-0" aria-label="Auditoria do cofre">
      <Card className="min-w-0 p-3">
        {audit.isPending ? (
          <LoadingState label="Carregando auditoria…" />
        ) : audit.isError ? (
          <div className="grid gap-3">
            {toolbar}
            <ErrorState
              title="Não foi possível carregar a auditoria"
              description="Tente consultar o histórico novamente."
              action={{ label: "Tentar novamente", onClick: () => void audit.refetch() }}
            />
          </div>
        ) : (
          <>
            {audit.isFetching && audit.data.items.length > 0 && (
              <p role="status" className="mb-2 text-xs text-muted-foreground">
                Atualizando auditoria…
              </p>
            )}
            <ConfigurableTable
              listKey={listKey}
              tableLabel="Eventos de auditoria"
              toolbar={toolbar}
              toolbarClassName="basis-32"
              columns={columns.map((column) => ({ ...column, disableSort: true }))}
              rows={audit.data.items}
              rowKey={(event) => event.id}
              emptyState={
                audit.isFetching ? (
                  <LoadingState label="Atualizando auditoria…" />
                ) : (
                  <EmptyState
                    title="Nenhum evento encontrado"
                    description="As operações do cofre aparecerão aqui quando corresponderem a esta consulta."
                  />
                )
              }
              remote={{
                page: audit.data.page,
                pageSize: audit.data.pageSize,
                requestedPageSize: pageSize,
                total: audit.data.total,
                sort: null,
                busy: audit.isFetching,
                onPageChange: setPage,
                onPageSizeChange: (size) => {
                  setPageSize(size);
                  setPage(1);
                },
                onSortChange: () => undefined,
              }}
            />
          </>
        )}
      </Card>
    </section>
  );
}
