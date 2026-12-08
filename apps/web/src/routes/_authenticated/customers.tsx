import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Eye, Loader2, Pencil, Plus, Search, Trash2, Users } from "lucide-react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { getMyTenantId } from "@/lib/tenant";
import { PageHeader, EmptyStub } from "@/components/empty-stub";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { ConfigurableTable, type ListColumn } from "@/components/configurable-table";
import { ErrorState, LoadingState } from "@/components/data-state";
import { VaultPanel } from "@/components/vault/vault-panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import {
  maskCNPJ,
  maskPhone,
  maskCEP,
  isValidCNPJ,
  isValidWebsite,
  normalizePhone,
  unmask,
} from "@/lib/masks";
import { ReadOnlyNotice, ReadOnlyProvider, useModulePermissions } from "@/lib/permission-ui";
import { canViewPasswordVault } from "@/lib/permission-catalog";
import { usePermissions } from "@/lib/use-permissions";
import { getUserFacingError, getValidationErrorMessage } from "@/lib/user-facing-error";
import {
  cnaeSchema,
  extractCnaesFromCnpjLookup,
  formatCnaeCode,
  parseStoredCnaes,
  type Cnae,
} from "@/lib/cnae";

export const Route = createFileRoute("/_authenticated/customers")({
  validateSearch: z.object({ record: z.string().optional() }),
  head: () => ({ meta: [{ title: "Clientes - APTicket" }] }),
  component: CustomersPage,
});

type Company = {
  id: string;
  name: string;
  fantasy_name: string | null;
  cnpj: string | null;
  cnaes: Cnae[];
  phone: string | null;
  website: string | null;
  address_street: string | null;
  address_number: string | null;
  address_complement: string | null;
  address_neighborhood: string | null;
  address_city: string | null;
  address_state: string | null;
  address_zip: string | null;
  is_vip: boolean;
  notes: string | null;
};

type CompanyRow = Omit<
  Company,
  | "address_street"
  | "address_number"
  | "address_complement"
  | "address_neighborhood"
  | "address_zip"
  | "notes"
>;

type CustomerContact = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  job_title: string | null;
  can_open_tickets: boolean;
  is_active: boolean;
};

const schema = z.object({
  name: z.string().trim().min(1, "Nome obrigatório").max(150),
  fantasy_name: z.string().trim().max(150).optional().or(z.literal("")),
  cnpj: z
    .string()
    .trim()
    .max(20)
    .optional()
    .or(z.literal(""))
    .refine((v) => !v || isValidCNPJ(v), "CNPJ inválido"),
  phone: z
    .string()
    .trim()
    .max(40)
    .optional()
    .or(z.literal(""))
    .refine((v) => !v || unmask(v).length >= 10, "Telefone inválido"),
  website: z
    .string()
    .trim()
    .max(200)
    .optional()
    .or(z.literal(""))
    .refine((v) => !v || isValidWebsite(v), "Website inválido"),
  address_zip: z
    .string()
    .trim()
    .max(10)
    .optional()
    .or(z.literal(""))
    .refine((v) => !v || unmask(v).length === 8, "CEP inválido"),
  address_street: z.string().trim().max(200).optional().or(z.literal("")),
  address_number: z.string().trim().max(20).optional().or(z.literal("")),
  address_complement: z.string().trim().max(120).optional().or(z.literal("")),
  address_neighborhood: z.string().trim().max(120).optional().or(z.literal("")),
  address_city: z.string().trim().max(100).optional().or(z.literal("")),
  address_state: z.string().trim().max(2).optional().or(z.literal("")),
  is_vip: z.boolean(),
  notes: z.string().trim().max(2000).optional().or(z.literal("")),
  cnaes: z.array(cnaeSchema).max(200),
});

function CustomersPage() {
  const { record } = Route.useSearch();
  const navigate = Route.useNavigate();
  const access = useModulePermissions("clientes");
  const contactsAccess = useModulePermissions("contatos");
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<CompanyRow | null>(null);
  const [contactsCompany, setContactsCompany] = useState<CompanyRow | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["companies"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("id,name,fantasy_name,cnpj,cnaes,phone,website,address_city,address_state,is_vip")
        .order("name");
      if (error) throw error;
      return (data ?? []).map((company) => ({
        ...company,
        cnaes: parseStoredCnaes(company.cnaes),
      })) as CompanyRow[];
    },
  });

  useEffect(() => {
    if (!record) return;
    setEditingId(record);
    setOpen(true);
    void navigate({ search: {}, replace: true });
  }, [navigate, record]);

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("companies").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Cliente removido");
      qc.invalidateQueries({ queryKey: ["companies"] });
      setToDelete(null);
    },
  });

  return (
    <div className="p-6 space-y-4">
      <PageHeader
        title="Clientes"
        subtitle="Empresas atendidas, contratos e franquia de horas."
        icon={Building2}
        actions={
          access.create ? (
            <Button
              size="sm"
              onClick={() => {
                setEditingId(null);
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4 mr-1" /> Novo cliente
            </Button>
          ) : undefined
        }
      />

      {isLoading ? (
        <LoadingState label="Carregando clientes…" />
      ) : isError && !data ? (
        <ErrorState
          title="Clientes indisponíveis"
          description="Não foi possível carregar a listagem de clientes."
          action={{ label: "Tentar novamente", onClick: () => void refetch() }}
        />
      ) : !data?.length ? (
        <EmptyStub
          title="Nenhum cliente cadastrado"
          message="Cadastre clientes e vincule contratos ativos para permitir abertura de tickets."
        />
      ) : (
        <Card className="p-3">
          <ConfigurableTable<CompanyRow>
            listKey="customers"
            rows={data}
            rowKey={(c) => c.id}
            defaultColumns={["name", "cnpj", "cnae", "phone", "vip"]}
            columns={
              [
                {
                  key: "name",
                  label: "Nome",
                  className: "font-medium",
                  accessor: (c) => `${c.name} ${c.fantasy_name ?? ""}`,
                  cell: (c) => (
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <div>{c.name}</div>
                        {c.fantasy_name && (
                          <div className="text-xs text-muted-foreground">{c.fantasy_name}</div>
                        )}
                      </div>
                    </div>
                  ),
                },
                {
                  key: "cnpj",
                  label: "CNPJ",
                  className: "text-sm",
                  cell: (c) => (c.cnpj ? maskCNPJ(c.cnpj) : "-"),
                },
                {
                  key: "cnae",
                  label: "CNAE principal",
                  className: "text-sm",
                  accessor: (company) => {
                    const primary = company.cnaes.find((cnae) => cnae.is_primary);
                    return primary ? `${primary.code} ${primary.description}` : "";
                  },
                  cell: (company) => {
                    const primary = company.cnaes.find((cnae) => cnae.is_primary);
                    return primary ? (
                      <div className="max-w-64" title={primary.description}>
                        <Badge variant="secondary" className="font-mono">
                          {formatCnaeCode(primary.code)}
                        </Badge>
                        <div className="mt-1 truncate text-xs text-muted-foreground">
                          {primary.description}
                        </div>
                      </div>
                    ) : (
                      "-"
                    );
                  },
                },
                {
                  key: "phone",
                  label: "Telefone",
                  className: "text-sm",
                  cell: (c) => (c.phone ? maskPhone(c.phone) : "-"),
                },
                {
                  key: "website",
                  label: "Website",
                  className: "text-sm",
                  cell: (c) => c.website || "-",
                },
                {
                  key: "city",
                  label: "Cidade",
                  className: "text-sm",
                  accessor: (c) => c.address_city ?? "",
                  cell: (c) => c.address_city || "-",
                },
                {
                  key: "state",
                  label: "UF",
                  className: "text-sm",
                  accessor: (c) => c.address_state ?? "",
                  cell: (c) => c.address_state || "-",
                },
                {
                  key: "vip",
                  label: "VIP",
                  accessor: (c) => (c.is_vip ? "VIP" : "Não VIP"),
                  cell: (c) => (c.is_vip ? <Badge variant="secondary">VIP</Badge> : null),
                },
              ] as ListColumn<CompanyRow>[]
            }
            rowActions={(c) => (
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Ver contatos vinculados a ${c.name}`}
                  title={
                    contactsAccess.view
                      ? `Ver contatos vinculados a ${c.name}`
                      : "Sem permissão para visualizar contatos"
                  }
                  disabled={!contactsAccess.view}
                  onClick={() => setContactsCompany(c)}
                >
                  <Users className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`${access.edit ? "Editar" : "Visualizar"} cliente ${c.name}`}
                  onClick={() => {
                    setEditingId(c.id);
                    setOpen(true);
                  }}
                >
                  {access.edit ? <Pencil className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
                {access.delete && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remover cliente ${c.name}`}
                    onClick={() => setToDelete(c)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </>
            )}
          />
        </Card>
      )}

      <CompanyDialog
        open={open}
        onOpenChange={setOpen}
        editingId={editingId}
        readOnly={editingId ? !access.edit : !access.create}
      />
      <CustomerContactsDialog
        company={contactsCompany}
        onOpenChange={(dialogOpen) => !dialogOpen && setContactsCompany(null)}
      />

      {access.delete && (
        <AlertDialog
          open={!!toDelete}
          onOpenChange={(o) => {
            if (o || del.isPending) return;
            del.reset();
            setToDelete(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remover cliente?</AlertDialogTitle>
              <AlertDialogDescription>
                Esta ação removerá <b>{toDelete?.name}</b> e todos os contatos e contratos
                vinculados.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {del.error && (
              <p className="text-sm text-destructive" role="alert">
                {getUserFacingError(del.error, "Não foi possível remover o cliente.")}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={del.isPending}>Cancelar</AlertDialogCancel>
              <AlertDialogAction
                disabled={del.isPending}
                onClick={(event) => {
                  event.preventDefault();
                  if (toDelete && !del.isPending) del.mutate(toDelete.id);
                }}
              >
                {del.isPending ? "Removendo…" : "Remover"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}

function CustomerContactsDialog({
  company,
  onOpenChange,
}: {
  company: CompanyRow | null;
  onOpenChange(open: boolean): void;
}) {
  const contacts = useQuery({
    queryKey: ["customer-contacts", company?.id],
    enabled: Boolean(company),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contacts")
        .select("id,name,email,phone,job_title,can_open_tickets,is_active")
        .eq("company_id", company!.id)
        .order("name");
      if (error) throw error;
      return (data ?? []) as CustomerContact[];
    },
  });

  return (
    <Dialog open={Boolean(company)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Contatos de {company?.name}</DialogTitle>
          <DialogDescription>
            Pessoas vinculadas ao cliente, incluindo contatos ativos e inativos.
          </DialogDescription>
        </DialogHeader>

        {contacts.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Carregando contatos…
          </div>
        ) : contacts.isError ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            Não foi possível consultar os contatos deste cliente.
          </div>
        ) : !contacts.data?.length ? (
          <div className="rounded-lg border border-dashed p-8 text-center">
            <Users className="mx-auto h-8 w-8 text-muted-foreground/60" />
            <p className="mt-3 font-medium">Nenhum contato vinculado</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Cadastre um contato e selecione este cliente no vínculo.
            </p>
          </div>
        ) : (
          <div className="divide-y overflow-hidden rounded-lg border">
            {contacts.data.map((contact) => (
              <article
                key={contact.id}
                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{contact.name}</span>
                    {!contact.is_active && <Badge variant="outline">Inativo</Badge>}
                    {!contact.can_open_tickets && (
                      <Badge variant="secondary">Sem abertura de tickets</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {contact.job_title || "Cargo não informado"}
                  </p>
                </div>
                <div className="min-w-0 text-left text-xs sm:text-right">
                  <p className="truncate font-medium">{contact.email || "E-mail não informado"}</p>
                  <p className="mt-1 text-muted-foreground">
                    {contact.phone ? maskPhone(contact.phone) : "Telefone não informado"}
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CompanyDialog({
  open,
  onOpenChange,
  editingId,
  readOnly,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editingId: string | null;
  readOnly: boolean;
}) {
  const qc = useQueryClient();
  const permissions = usePermissions();
  const [tab, setTab] = useState("dados");
  const detail = useQuery({
    queryKey: ["companies", "detail", editingId],
    enabled: open && Boolean(editingId),
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from("companies")
        .select(
          "id,name,fantasy_name,cnpj,cnaes,phone,website,address_zip,address_street,address_number,address_complement,address_neighborhood,address_city,address_state,is_vip,notes",
        )
        .eq("id", editingId!)
        .abortSignal(signal)
        .single();
      if (error) throw error;
      return data;
    },
  });
  const editing = detail.data;
  const waitingForDetails = Boolean(editingId && !editing);
  const canViewVault = open && Boolean(editing) && canViewPasswordVault(permissions.has);
  const activeTab = tab === "cofre" && !canViewVault ? "dados" : tab;
  const initializedFor = useRef<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    fantasy_name: "",
    cnpj: "",
    cnaes: [] as Cnae[],
    phone: "",
    website: "",
    address_zip: "",
    address_street: "",
    address_number: "",
    address_complement: "",
    address_neighborhood: "",
    address_city: "",
    address_state: "",
    is_vip: false,
    notes: "",
  });
  const [lookingUp, setLookingUp] = useState(false);
  const [cepLookup, setCepLookup] = useState(false);

  useEffect(() => {
    if (!open) {
      initializedFor.current = null;
      setTab("dados");
      return;
    }
    const target = editingId ?? "new";
    if (waitingForDetails || initializedFor.current === target) return;
    initializedFor.current = target;
    setForm({
      name: editing?.name ?? "",
      fantasy_name: editing?.fantasy_name ?? "",
      cnpj: editing?.cnpj ? maskCNPJ(editing.cnpj) : "",
      cnaes: parseStoredCnaes(editing?.cnaes),
      phone: editing?.phone ? maskPhone(editing.phone) : "",
      website: editing?.website ?? "",
      address_zip: editing?.address_zip ? maskCEP(editing.address_zip) : "",
      address_street: editing?.address_street ?? "",
      address_number: editing?.address_number ?? "",
      address_complement: editing?.address_complement ?? "",
      address_neighborhood: editing?.address_neighborhood ?? "",
      address_city: editing?.address_city ?? "",
      address_state: editing?.address_state ?? "",
      is_vip: editing?.is_vip ?? false,
      notes: editing?.notes ?? "",
    });
  }, [open, editing, editingId, waitingForDetails]);

  const save = useMutation({
    mutationFn: async (payload: z.infer<typeof schema>) => {
      const values = {
        name: payload.name,
        fantasy_name: payload.fantasy_name || null,
        cnpj: payload.cnpj || null,
        cnaes: payload.cnaes,
        phone: payload.phone ? normalizePhone(payload.phone) : null,
        website: payload.website || null,
        address_zip: payload.address_zip || null,
        address_street: payload.address_street || null,
        address_number: payload.address_number || null,
        address_complement: payload.address_complement || null,
        address_neighborhood: payload.address_neighborhood || null,
        address_city: payload.address_city || null,
        address_state: payload.address_state ? payload.address_state.toUpperCase() : null,
        is_vip: payload.is_vip,
        notes: payload.notes || null,
      };

      if (editingId) {
        const { error } = await supabase.from("companies").update(values).eq("id", editingId);
        if (error) throw error;
      } else {
        const tenantId = await getMyTenantId();
        if (!tenantId) throw new Error("Tenant não encontrado");
        const { error } = await supabase
          .from("companies")
          .insert({ ...values, tenant_id: tenantId });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success(editingId ? "Cliente atualizado" : "Cliente criado");
      qc.invalidateQueries({ queryKey: ["companies"] });
      onOpenChange(false);
    },
    onError: (e: Error) =>
      toast.error(
        e.message.includes("companies_tenant_cnpj_uidx")
          ? "Já existe um cliente cadastrado com este CNPJ."
          : getUserFacingError(e, "Não foi possível salvar o cliente."),
      ),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            {readOnly ? "Visualizar cliente" : editingId ? "Editar cliente" : "Novo cliente"}
          </DialogTitle>
        </DialogHeader>
        {waitingForDetails &&
          (detail.isError ? (
            <ErrorState
              title="Cadastro indisponível"
              description="Não foi possível carregar os dados do cliente."
              action={{ label: "Tentar novamente", onClick: () => void detail.refetch() }}
            />
          ) : (
            <LoadingState label="Carregando cadastro…" />
          ))}
        <Tabs value={activeTab} onValueChange={setTab} className="w-full min-w-0">
          {!waitingForDetails && (
            <TabsList
              aria-label="Ficha do cliente"
              className="flex h-auto w-full flex-wrap justify-start [&>button]:min-h-11 sm:[&>button]:min-h-8"
            >
              <TabsTrigger value="dados">Dados</TabsTrigger>
              <TabsTrigger value="endereco">Endereço</TabsTrigger>
              <TabsTrigger value="atividades">
                Atividades{form.cnaes.length ? ` (${form.cnaes.length})` : ""}
              </TabsTrigger>
              {canViewVault && <TabsTrigger value="cofre">Cofre de Senhas</TabsTrigger>}
            </TabsList>
          )}
          <ReadOnlyProvider readOnly={readOnly}>
            <form
              hidden={waitingForDetails || activeTab === "cofre"}
              className="mt-4 space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (readOnly || waitingForDetails || save.isPending) return;
                const r = schema.safeParse(form);
                if (!r.success) {
                  toast.error(getValidationErrorMessage(r.error));
                  return;
                }
                save.mutate(r.data);
              }}
            >
              <ReadOnlyNotice show={readOnly} />
              <TabsContent
                value="dados"
                className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
              >
                <div className="sm:col-span-2 lg:col-span-4">
                  <Label>Razão social *</Label>
                  <Input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Nome fantasia</Label>
                  <Input
                    value={form.fantasy_name}
                    onChange={(e) => setForm({ ...form, fantasy_name: e.target.value })}
                  />
                </div>
                <div>
                  <Label>CNPJ</Label>
                  <div className="flex gap-2">
                    <Input
                      value={form.cnpj}
                      onChange={(e) => {
                        const cnpj = maskCNPJ(e.target.value);
                        setForm({
                          ...form,
                          cnpj,
                          cnaes: unmask(cnpj) === unmask(form.cnpj) ? form.cnaes : [],
                        });
                      }}
                      placeholder="00.000.000/0000-00"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label="Consultar dados do CNPJ"
                      title="Consultar dados do CNPJ"
                      disabled={readOnly || lookingUp}
                      onClick={async () => {
                        const digits = unmask(form.cnpj);
                        if (digits.length !== 14 || !isValidCNPJ(digits)) {
                          toast.error("Informe um CNPJ válido");
                          return;
                        }
                        setLookingUp(true);
                        try {
                          const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${digits}`);
                          if (!res.ok) throw new Error("CNPJ não encontrado");
                          const d = (await res.json()) as Record<string, unknown>;
                          const cnaes = extractCnaesFromCnpjLookup(d);
                          setForm((f) => ({
                            ...f,
                            name: String(d.razao_social || f.name),
                            fantasy_name: String(d.nome_fantasia || f.fantasy_name),
                            phone: d.ddd_telefone_1 ? maskPhone(String(d.ddd_telefone_1)) : f.phone,
                            address_zip: d.cep ? maskCEP(String(d.cep)) : f.address_zip,
                            address_street: String(d.logradouro || f.address_street),
                            address_number: d.numero ? String(d.numero) : f.address_number,
                            address_neighborhood: String(d.bairro || f.address_neighborhood),
                            address_complement: String(d.complemento || f.address_complement),
                            address_city: String(d.municipio || f.address_city),
                            address_state: String(d.uf || f.address_state),
                            cnaes,
                          }));
                          toast.success(
                            cnaes.length
                              ? `Dados preenchidos e ${cnaes.length} CNAE${cnaes.length === 1 ? "" : "s"} localizado${cnaes.length === 1 ? "" : "s"}`
                              : "Dados preenchidos pela Receita Federal",
                          );
                        } catch (err) {
                          toast.error(
                            err instanceof Error ? err.message : "Falha ao consultar CNPJ",
                          );
                        } finally {
                          setLookingUp(false);
                        }
                      }}
                    >
                      {lookingUp ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
                <div>
                  <Label>Telefone</Label>
                  <Input
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: maskPhone(e.target.value) })}
                    placeholder="55 11 99999-9999"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-2">
                  <Label>Website</Label>
                  <Input
                    value={form.website}
                    onChange={(e) => setForm({ ...form, website: e.target.value })}
                  />
                </div>
                <div className="flex items-center justify-between rounded-md border p-3 sm:col-span-2 lg:col-span-2">
                  <div>
                    <div className="text-sm font-medium">Cliente VIP</div>
                    <div className="text-xs text-muted-foreground">Prioriza tickets na inbox.</div>
                  </div>
                  <Switch
                    checked={form.is_vip}
                    onCheckedChange={(v) => setForm({ ...form, is_vip: v })}
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <Label>Observações</Label>
                  <Textarea
                    rows={3}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  />
                </div>
              </TabsContent>
              <TabsContent
                value="endereco"
                className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
              >
                <div>
                  <Label>CEP</Label>
                  <div className="flex gap-2">
                    <Input
                      value={form.address_zip}
                      onChange={(e) => setForm({ ...form, address_zip: maskCEP(e.target.value) })}
                      placeholder="00000-000"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={readOnly || cepLookup}
                      onClick={async () => {
                        const digits = unmask(form.address_zip);
                        if (digits.length !== 8) {
                          toast.error("Informe um CEP válido");
                          return;
                        }
                        setCepLookup(true);
                        try {
                          const res = await fetch(`https://brasilapi.com.br/api/cep/v2/${digits}`);
                          if (!res.ok) throw new Error("CEP não encontrado");
                          const d = await res.json();
                          setForm((f) => ({
                            ...f,
                            address_street: d.street || f.address_street,
                            address_neighborhood: d.neighborhood || f.address_neighborhood,
                            address_city: d.city || f.address_city,
                            address_state: d.state || f.address_state,
                          }));
                          toast.success("Endereço preenchido pelo CEP");
                        } catch (err) {
                          toast.error(
                            err instanceof Error ? err.message : "Falha ao consultar CEP",
                          );
                        } finally {
                          setCepLookup(false);
                        }
                      }}
                    >
                      {cepLookup ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
                <div>
                  <Label>Estado (UF)</Label>
                  <Input
                    maxLength={2}
                    value={form.address_state}
                    onChange={(e) =>
                      setForm({ ...form, address_state: e.target.value.toUpperCase() })
                    }
                    placeholder="SP"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <Label>Logradouro</Label>
                  <Input
                    value={form.address_street}
                    onChange={(e) => setForm({ ...form, address_street: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Número</Label>
                  <Input
                    value={form.address_number}
                    onChange={(e) => setForm({ ...form, address_number: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Bairro</Label>
                  <Input
                    value={form.address_neighborhood}
                    onChange={(e) => setForm({ ...form, address_neighborhood: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Complemento</Label>
                  <Input
                    value={form.address_complement}
                    onChange={(e) => setForm({ ...form, address_complement: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label>Cidade</Label>
                  <Input
                    value={form.address_city}
                    onChange={(e) => setForm({ ...form, address_city: e.target.value })}
                  />
                </div>
              </TabsContent>
              <TabsContent value="atividades" className="mt-4">
                <div className="mb-3">
                  <h3 className="text-sm font-semibold">Atividades econômicas da empresa</h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    CNAEs obtidos na consulta do CNPJ. Faça uma nova consulta para atualizar esta
                    relação conforme os dados públicos da Receita Federal.
                  </p>
                </div>

                {form.cnaes.length ? (
                  <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                    {form.cnaes.map((cnae) => (
                      <div
                        key={cnae.code}
                        className={`rounded-lg border p-3 ${
                          cnae.is_primary
                            ? "border-primary/40 bg-primary/5 shadow-sm"
                            : "bg-muted/20"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground">
                            {formatCnaeCode(cnae.code)}
                          </span>
                          {cnae.is_primary && <Badge>Principal</Badge>}
                        </div>
                        <p className="mt-1 text-sm leading-relaxed text-foreground/90">
                          {cnae.description}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed bg-muted/20 px-4 py-8 text-center">
                    <Building2 className="mx-auto h-8 w-8 text-muted-foreground/60" />
                    <p className="mt-3 text-sm font-medium">Nenhum CNAE carregado</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Informe um CNPJ válido na aba Dados e utilize o botão de consulta.
                    </p>
                  </div>
                )}
              </TabsContent>
              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                  {readOnly ? "Fechar" : "Cancelar"}
                </Button>
                {!readOnly && (
                  <Button type="submit" disabled={save.isPending}>
                    {save.isPending ? "Salvando…" : "Salvar"}
                  </Button>
                )}
              </DialogFooter>
            </form>
          </ReadOnlyProvider>
          {canViewVault && editing && (
            <TabsContent value="cofre" className="mt-4">
              <VaultPanel key={editing.id} companyId={editing.id} />
            </TabsContent>
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
