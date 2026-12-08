import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { useEffect, useId, useState, type FormEvent } from "react";
import { z } from "zod";
import { PaginationControls } from "@/components/configurable-table";
import { EmptyState, ErrorState, LoadingState } from "@/components/data-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { backendClient } from "@/lib/backend-client";
import { tablePageSizes } from "@/lib/table-preferences";
import { vaultButtonClass, vaultInputClass, vaultSelectClass } from "./vault-controls";
import { buildVaultPath, vaultFieldLabels, type VaultResult } from "./vault-model";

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
  address: "Endereço",
  port: "Porta",
  tags: "Tags",
  expires_at: "Expiração",
  equipment_id: "Equipamento",
  company_id: "Cliente",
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
  queryScope,
  companyId,
  canViewEquipment,
  canViewTickets,
}: {
  queryScope: readonly string[];
  companyId?: string;
  canViewEquipment: boolean;
  canViewTickets: boolean;
}) {
  const id = useId();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [draft, setDraft] = useState({ company: "", entry: "" });
  const [filters, setFilters] = useState(draft);
  const [error, setError] = useState(false);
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
  }

  function clear() {
    const empty = { company: "", entry: "" };
    setDraft(empty);
    setFilters(empty);
    setError(false);
    setPage(1);
  }

  return (
    <section className="grid gap-3" aria-label="Auditoria do cofre">
      <form onSubmit={apply} className="flex flex-wrap items-end gap-2">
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
        <Button type="submit" variant="outline" className={vaultButtonClass}>
          Filtrar
        </Button>
        {(filters.company || filters.entry || error) && (
          <Button type="button" variant="ghost" className={vaultButtonClass} onClick={clear}>
            Limpar filtros
          </Button>
        )}
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          Confira o formato dos identificadores informados.
        </p>
      )}
      {audit.isPending ? (
        <LoadingState label="Carregando auditoria…" />
      ) : audit.isError ? (
        <ErrorState
          title="Não foi possível carregar a auditoria"
          description="Tente consultar o histórico novamente."
          action={{ label: "Tentar novamente", onClick: () => void audit.refetch() }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <PaginationControls
              page={audit.data.page}
              pageSize={audit.data.pageSize}
              pageCount={Math.max(1, Math.ceil(audit.data.total / audit.data.pageSize))}
              total={audit.data.total}
              onPageChange={setPage}
              busy={audit.isFetching}
            />
            <div className="flex items-center gap-2">
              <Label htmlFor={`${id}-size`}>Registros por página</Label>
              <select
                id={`${id}-size`}
                className={`${vaultSelectClass} w-auto`}
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
              >
                {tablePageSizes.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {audit.isFetching && (
            <p role="status" className="text-xs text-muted-foreground">
              Atualizando auditoria…
            </p>
          )}
          {audit.data.items.length ? (
            <>
              <p className="text-xs text-muted-foreground md:hidden">
                Deslize a tabela para ver todas as referências.
              </p>
              <Table
                containerClassName="max-h-[calc(100dvh-16rem)] rounded-md border bg-card"
                aria-label="Eventos de auditoria"
              >
                <TableHeader>
                  <TableRow>
                    {["Data e hora", "Ator", "Ação", "Referências", "Campos alterados"].map(
                      (label) => (
                        <TableHead
                          className="whitespace-nowrap bg-muted text-xs font-semibold"
                          key={label}
                          scope="col"
                        >
                          {label}
                        </TableHead>
                      ),
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {audit.data.items.map((event) => (
                    <TableRow key={event.id} className="align-top text-xs [&>td]:align-top">
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {format(parseISO(event.created_at), "dd/MM/yyyy HH:mm xxx")}
                      </TableCell>
                      <TableCell>{event.actor_name || event.actor_id || "—"}</TableCell>
                      <TableCell>
                        <span className="font-medium">
                          {actions[event.action] ?? "Operação do cofre"}
                        </span>
                        {event.attempted_action && (
                          <p className="text-muted-foreground">
                            {actions[event.attempted_action] ?? "Operação do cofre"}
                          </p>
                        )}
                      </TableCell>
                      <TableCell>
                        <AuditRefs
                          event={event}
                          canViewEquipment={canViewEquipment}
                          canViewTickets={canViewTickets}
                        />
                      </TableCell>
                      <TableCell>
                        {event.changed_fields.map((field) => fields[field] ?? field).join(", ") ||
                          "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          ) : (
            <EmptyState
              title="Nenhum evento encontrado"
              description="As operações do cofre aparecerão aqui quando corresponderem a esta consulta."
            />
          )}
        </>
      )}
    </section>
  );
}
