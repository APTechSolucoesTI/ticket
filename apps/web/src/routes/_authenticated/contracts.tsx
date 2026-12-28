import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, FileText, Eye } from "lucide-react";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { getMyTenantId } from "@/lib/tenant";
import { PageHeader, EmptyStub } from "@/components/empty-stub";
import { ErrorState } from "@/components/data-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { CurrencyInput, QuantityInput } from "@/components/ui/decimal-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RichTextEditor } from "@/components/rich-text-editor";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContractMeasurements } from "@/components/contract-measurements";
import { ContractNfseFields } from "@/components/contract-nfse-fields";
import {
  emptyFiscalParameters,
  fiscalParametersSchema,
  fiscalParametersForBilling,
  nfseRegimes,
  readFiscalParameters,
  type FiscalParameters,
} from "@/lib/contract-nfse-details";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfigurableTable, type ListColumn } from "@/components/configurable-table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { ReadOnlyNotice, ReadOnlyProvider, useModulePermissions } from "@/lib/permission-ui";
import { getUserFacingError, getValidationErrorMessage } from "@/lib/user-facing-error";
import { formatCurrency } from "@/lib/number-format";
import { ContractAllocationEditor } from "@/components/contract-allocation-editor";
import {
  contractNfseSchema,
  getMissingContractNfseFields,
  applyContractNfsePatch,
  emptyContractNfse,
  SERVICE_INVOICE_BILLING_TYPE,
  toContractNfseValues,
  type ContractNfseForm,
  type ContractNfseValues,
} from "@/lib/contract-nfse";
import {
  allocationError,
  allocationPayload,
  allocationSummary,
  legacyAllocation,
  type ContractAllocation,
} from "@/lib/contract-allocations";

export const Route = createFileRoute("/_authenticated/contracts")({
  head: () => ({ meta: [{ title: "Contratos - APTicket" }] }),
  component: ContractsPage,
});
const db = supabase as unknown as SupabaseClient;

type BillingModel = "hours_package" | "per_equipment" | "per_service";
type BillingType = "service_invoice" | "invoice" | "simple_receipt";
type CollectionType = "boleto_pf" | "boleto_inter_pj" | "carteira";
type MeasurementFrequency = "mensal" | "trimestral" | "semestral" | "anual" | "unica";
type DueType = "fixo" | "util";
type EquipmentTier = { min: number; max: number; price: number };
type ServiceItem = { reference: string; description: string; quantity: number; price: number };

type ContractOperator = {
  id: string;
  legal_name: string;
  trade_name: string | null;
  nfse_simples_nacional: keyof typeof nfseRegimes | null;
  nfse_approximate_tax_percentage: number | null;
};

type Contract = ContractNfseValues & {
  nfse_tax_parameters: unknown;
  id: string;
  operating_company_id: string;
  company_id: string;
  contract_type_id: string | null;
  sla_policy_id: string | null;
  status: "active" | "suspended" | "expired" | "cancelled";
  starts_at: string;
  ends_at: string;
  billing_model: BillingModel;
  hours_monthly_quota: number;
  extra_hour_price: number;
  monthly_value: number;
  equipment_tiers: EquipmentTier[];
  service_items: ServiceItem[];
  includes_remote: boolean;
  includes_lab: boolean;
  includes_onsite: boolean;
  auto_renew: boolean;
  numero_contrato: string;
  tipo_medicao: MeasurementFrequency;
  billing_type: BillingType;
  collection_type: CollectionType;
  emite_nf: boolean;
  emite_boleto: boolean;
  tipo_vencimento: DueType;
  dia_vencimento: number;
  description: string | null;
  notes: string | null;
  category_allocations?: ContractAllocation[] | null;
  cost_center_allocations?: ContractAllocation[] | null;
  financial_category_id: string | null;
  cost_center_id: string | null;
  companies?: { name: string } | null;
  operating_companies?: ContractOperator | null;
  contract_types?: { name: string } | null;
  sla_policies?: { name: string } | null;
  financial_categories?: { code: string; name: string } | null;
  financial_cost_centers?: { code: string; name: string } | null;
};

const tierSchema = z.object({
  min: z.number().int().min(0),
  max: z.number().int().min(0),
  price: z.number().min(0),
});

const serviceSchema = z.object({
  reference: z.string().trim().max(60),
  description: z.string().trim().max(200),
  quantity: z.number().min(0),
  price: z.number().min(0),
});

const equipmentTiersSchema = z.array(tierSchema);
const serviceItemsSchema = z.array(serviceSchema);

const schema = z
  .object({
    operating_company_id: z.string().uuid("Selecione uma empresa operadora"),
    company_id: z.string().uuid("Selecione um cliente"),
    contract_type_id: z.string().uuid().nullable(),
    sla_policy_id: z.string().uuid().nullable(),
    status: z.enum(["active", "suspended", "expired", "cancelled"]),
    starts_at: z.string().min(1, "Início obrigatório"),
    ends_at: z.string().min(1, "Fim obrigatório"),
    billing_model: z.enum(["hours_package", "per_equipment", "per_service"]),
    hours_monthly_quota: z.number().int().min(0),
    extra_hour_price: z.number().min(0),
    monthly_value: z.number().min(0),
    equipment_tiers: equipmentTiersSchema,
    service_items: serviceItemsSchema,
    includes_remote: z.boolean(),
    includes_lab: z.boolean(),
    includes_onsite: z.boolean(),
    auto_renew: z.boolean(),
    tipo_medicao: z.enum(["mensal", "trimestral", "semestral", "anual", "unica"]),
    billing_type: z.enum(["service_invoice", "invoice", "simple_receipt"]),
    nfse: contractNfseSchema,
    nfseLocation: z.enum(["brazil", "abroad"]),
    nfseParameters: fiscalParametersSchema,
    collection_type: z.enum(["boleto_pf", "boleto_inter_pj", "carteira"]),
    tipo_vencimento: z.enum(["fixo", "util"]),
    dia_vencimento: z
      .number()
      .int()
      .min(1, "O dia deve ser no mínimo 1")
      .max(31, "O dia deve ser no máximo 31"),
    description: z.string().trim().max(4000).optional().or(z.literal("")),
    notes: z.string().trim().max(2000).optional().or(z.literal("")),
    financial_category_id: z.string().uuid().nullable(),
    cost_center_id: z.string().uuid().nullable(),
  })
  .superRefine((value, context) => {
    if (value.billing_type === SERVICE_INVOICE_BILLING_TYPE) {
      for (const [field, message] of getMissingContractNfseFields(value.nfse, value.nfseLocation)) {
        context.addIssue({ code: "custom", path: ["nfse", field], message });
      }
    }
    if (Boolean(value.financial_category_id) !== Boolean(value.cost_center_id)) {
      context.addIssue({
        code: "custom",
        path: ["financial_category_id"],
        message: "Selecione a categoria financeira e o centro de custo em conjunto.",
      });
    }
  });

const statusLabel: Record<Contract["status"], string> = {
  active: "Ativo",
  suspended: "Suspenso",
  expired: "Expirado",
  cancelled: "Cancelado",
};

const billingLabel: Record<BillingModel, string> = {
  hours_package: "Pacote de horas",
  per_equipment: "Por equipamento",
  per_service: "Por serviço",
};

const measurementFrequencyLabel: Record<MeasurementFrequency, string> = {
  mensal: "Mensal",
  trimestral: "Trimestral",
  semestral: "Semestral",
  anual: "Anual",
  unica: "Única",
};

const billingTypeLabel: Record<BillingType, string> = {
  service_invoice: "Emitir nota fiscal de serviço",
  invoice: "Emitir fatura",
  simple_receipt: "Emitir recibo simples",
};

const collectionTypeLabel: Record<CollectionType, string> = {
  boleto_pf: "Boleto PF",
  boleto_inter_pj: "Boleto Inter PJ",
  carteira: "Em carteira",
};

const DAY_IN_MS = 24 * 60 * 60 * 1000;

function formatContractDate(value: string) {
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
}

function isContractEndingSoon(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return false;

  const [todayYear = 0, todayMonth = 0, todayDay = 0] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date())
    .split("-")
    .map(Number);
  const today = Date.UTC(todayYear, todayMonth - 1, todayDay);
  const contractEnd = Date.UTC(year, month - 1, day);

  return (contractEnd - today) / DAY_IN_MS <= 30;
}

function ContractsPage() {
  const access = useModulePermissions("contratos");
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Contract | null>(null);
  const [toDelete, setToDelete] = useState<Contract | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["contracts"],
    queryFn: async () => {
      const { data, error } = await db
        .from("contracts")
        .select(
          `id, operating_company_id, company_id, contract_type_id, sla_policy_id, status,
           starts_at, ends_at, billing_model, hours_monthly_quota, extra_hour_price, monthly_value,
           equipment_tiers, service_items, includes_remote, includes_lab, includes_onsite,
           auto_renew, numero_contrato, tipo_medicao, billing_type, collection_type, emite_nf,
           nfse_national_tax_code, nfse_municipal_tax_code, nfse_nbs_code, nfse_service_description,
           nfse_service_municipality_code, nfse_service_country_code, nfse_iss_incidence_municipality_code, nfse_iss_taxation, nfse_iss_withholding, nfse_tax_parameters,
           emite_boleto, tipo_vencimento, dia_vencimento, description, notes, category_allocations,
           cost_center_allocations, financial_category_id, cost_center_id,
           companies(name), operating_companies(id, legal_name, trade_name, nfse_simples_nacional, nfse_approximate_tax_percentage), contract_types(name),
           sla_policies(name), financial_categories!contracts_financial_category_tenant_fk(code,name),
           financial_cost_centers!contracts_cost_center_tenant_fk(code,name)`,
        )
        .is("deleted_at", null)
        .order("starts_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((contract) => {
        const equipmentTiers = equipmentTiersSchema.safeParse(contract.equipment_tiers);
        const serviceItems = serviceItemsSchema.safeParse(contract.service_items);
        return {
          ...contract,
          equipment_tiers: equipmentTiers.success ? equipmentTiers.data : [],
          service_items: serviceItems.success ? serviceItems.data : [],
        } as unknown as Contract;
      });
    },
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.rpc("archive_customer_contract", { p_contract_id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Contrato removido");
      qc.invalidateQueries({ queryKey: ["contracts"] });
      setToDelete(null);
    },
    onError: (e: Error) =>
      toast.error(getUserFacingError(e, "Não foi possível remover o contrato.")),
  });

  return (
    <div className="p-6 space-y-4">
      <PageHeader
        title="Contratos de clientes"
        subtitle="Modelo de cobrança, inclusões técnicas, SLA e vigência."
        icon={FileText}
        actions={
          access.create ? (
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4 mr-1" /> Novo contrato
            </Button>
          ) : undefined
        }
      />

      {isLoading ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">Carregando…</Card>
      ) : isError ? (
        <ErrorState
          title="Não foi possível carregar os contratos"
          description="Os contratos permanecem cadastrados. Atualize a consulta para tentar novamente."
          action={{ label: "Atualizar", onClick: () => void refetch() }}
        />
      ) : !data?.length ? (
        <EmptyStub
          title="Nenhum contrato registrado"
          message="Clientes sem contrato vigente podem abrir tickets avulsos, sujeitos à cobrança direta."
        />
      ) : (
        <Card className="p-3">
          <ConfigurableTable<Contract>
            listKey="contracts"
            rows={data}
            rowKey={(c) => c.id}
            defaultColumns={[
              "number",
              "operator",
              "company",
              "type",
              "billing",
              "category",
              "cost_center",
              "sla",
              "period",
              "value",
              "includes",
              "status",
            ]}
            columns={
              [
                {
                  key: "number",
                  label: "Contrato",
                  className: "whitespace-nowrap font-mono text-xs font-semibold",
                  accessor: (c) => c.numero_contrato,
                  cell: (c) => c.numero_contrato,
                },
                {
                  key: "operator",
                  label: "Empresa operadora",
                  className: "text-sm",
                  accessor: (c) =>
                    c.operating_companies?.trade_name || c.operating_companies?.legal_name || "",
                  cell: (c) =>
                    c.operating_companies?.trade_name || c.operating_companies?.legal_name || "-",
                },
                {
                  key: "company",
                  label: "Cliente",
                  className: "font-medium",
                  accessor: (c) => c.companies?.name ?? "",
                  cell: (c) => (
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                      {c.companies?.name || "-"}
                    </div>
                  ),
                },
                {
                  key: "type",
                  label: "Tipo",
                  className: "text-sm",
                  accessor: (c) => c.contract_types?.name ?? "",
                  cell: (c) => c.contract_types?.name || "-",
                },
                {
                  key: "billing",
                  label: "Cobrança",
                  className: "text-sm",
                  accessor: (c) => billingLabel[c.billing_model],
                  cell: (c) => billingLabel[c.billing_model],
                },
                {
                  key: "measurement_frequency",
                  label: "Medição",
                  className: "text-sm",
                  accessor: (c) => c.tipo_medicao,
                  cell: (c) => measurementFrequencyLabel[c.tipo_medicao],
                },
                {
                  key: "category",
                  label: "Categoria financeira",
                  accessor: (c) =>
                    allocationSummary(c.category_allocations) || c.financial_categories?.name || "",
                  cell: (c) =>
                    allocationSummary(c.category_allocations) ||
                    (c.financial_categories
                      ? `${c.financial_categories.code} - ${c.financial_categories.name}`
                      : "-"),
                },
                {
                  key: "cost_center",
                  label: "Centro de custo",
                  accessor: (c) =>
                    allocationSummary(c.cost_center_allocations) ||
                    c.financial_cost_centers?.name ||
                    "",
                  cell: (c) =>
                    allocationSummary(c.cost_center_allocations) ||
                    (c.financial_cost_centers
                      ? `${c.financial_cost_centers.code} - ${c.financial_cost_centers.name}`
                      : "-"),
                },
                {
                  key: "sla",
                  label: "SLA",
                  className: "text-sm",
                  accessor: (c) => c.sla_policies?.name ?? "",
                  cell: (c) => c.sla_policies?.name || "-",
                },
                {
                  key: "period",
                  label: "Data Fim do Contrato",
                  className: "text-sm",
                  accessor: (c) => c.ends_at,
                  cell: (c) => (
                    <span
                      className={
                        isContractEndingSoon(c.ends_at) ? "font-bold text-destructive" : undefined
                      }
                    >
                      {formatContractDate(c.ends_at)}
                    </span>
                  ),
                },
                {
                  key: "starts_at",
                  label: "Início",
                  className: "text-sm",
                  accessor: (c) => c.starts_at,
                  cell: (c) => c.starts_at,
                },
                {
                  key: "hours",
                  label: "Horas/mês",
                  className: "text-sm",
                  accessor: (c) =>
                    c.billing_model === "hours_package" ? c.hours_monthly_quota : null,
                  cell: (c) =>
                    c.billing_model === "hours_package" ? `${c.hours_monthly_quota}h` : "-",
                },
                {
                  key: "extra",
                  label: "Hora extra",
                  className: "text-sm",
                  accessor: (c) => Number(c.extra_hour_price),
                  cell: (c) => formatCurrency(c.extra_hour_price),
                },
                {
                  key: "value",
                  label: "Valor",
                  className: "text-sm",
                  accessor: (c) =>
                    c.billing_model === "per_equipment"
                      ? (c.equipment_tiers?.[0]?.price ?? 0)
                      : Number(c.monthly_value),
                  cell: (c) => {
                    if (c.billing_model === "hours_package") return formatCurrency(c.monthly_value);
                    if (c.billing_model === "per_service") return formatCurrency(c.monthly_value);
                    if (!c.equipment_tiers?.length) return "-";

                    return (
                      <div className="space-y-0.5">
                        {c.equipment_tiers.map((t, i) => (
                          <div key={i} className="text-[11px]">
                            {t.min}-{t.max}: {formatCurrency(t.price)}
                          </div>
                        ))}
                      </div>
                    );
                  },
                },
                {
                  key: "includes",
                  label: "Inclui",
                  accessor: (c) =>
                    [
                      c.includes_remote ? "Remoto" : "",
                      c.includes_lab ? "Laboratório" : "",
                      c.includes_onsite ? "Visita" : "",
                    ]
                      .filter(Boolean)
                      .join(" "),
                  cell: (c) => (
                    <div className="flex flex-wrap gap-1">
                      {c.includes_remote && (
                        <Badge variant="outline" className="text-[10px]">
                          Remoto
                        </Badge>
                      )}
                      {c.includes_lab && (
                        <Badge variant="outline" className="text-[10px]">
                          Lab
                        </Badge>
                      )}
                      {c.includes_onsite && (
                        <Badge variant="outline" className="text-[10px]">
                          Visita
                        </Badge>
                      )}
                    </div>
                  ),
                },
                {
                  key: "renew",
                  label: "Renovação",
                  className: "text-sm",
                  accessor: (c) => (c.auto_renew ? "Automática" : "Manual"),
                  cell: (c) => (c.auto_renew ? "Automática" : "Manual"),
                },
                {
                  key: "status",
                  label: "Status",
                  cell: (c) => (
                    <Badge variant={c.status === "active" ? "default" : "outline"}>
                      {statusLabel[c.status]}
                    </Badge>
                  ),
                },
              ] as ListColumn<Contract>[]
            }
            rowActions={(c) => (
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`${access.edit ? "Editar" : "Visualizar"} contrato ${c.numero_contrato}`}
                  onClick={() => {
                    setEditing(c);
                    setOpen(true);
                  }}
                >
                  {access.edit ? <Pencil className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
                {access.delete && (
                  <Button variant="ghost" size="icon" onClick={() => setToDelete(c)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </>
            )}
          />
        </Card>
      )}

      <ContractDialog
        open={open}
        onOpenChange={setOpen}
        editing={editing}
        readOnly={editing ? !access.edit : !access.create}
      />

      {access.delete && (
        <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remover contrato?</AlertDialogTitle>
              <AlertDialogDescription>
                O contrato será removido somente se ainda não possuir medições. Esta ação não pode
                ser desfeita pela interface.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => toDelete && del.mutate(toDelete.id)}>
                Remover
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}

const NONE = "__none__";

type FormState = {
  numero_contrato: string;
  operating_company_id: string;
  company_id: string;
  contract_type_id: string;
  sla_policy_id: string;
  status: Contract["status"];
  starts_at: string;
  ends_at: string;
  billing_model: BillingModel;
  hours_monthly_quota: number;
  extra_hour_price: number;
  monthly_value: number;
  equipment_tiers: EquipmentTier[];
  service_items: ServiceItem[];

  includes_remote: boolean;
  includes_lab: boolean;
  includes_onsite: boolean;
  auto_renew: boolean;
  tipo_medicao: MeasurementFrequency;
  billing_type: BillingType;
  nfse: ContractNfseForm;
  nfseParameters: FiscalParameters;
  nfseLocation: "brazil" | "abroad";
  collection_type: CollectionType;
  tipo_vencimento: DueType;
  dia_vencimento: number;
  description: string;
  notes: string;
  financial_category_id: string;
  cost_center_id: string;
};

function ContractDialog({
  open,
  onOpenChange,
  editing,
  readOnly,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editing: Contract | null;
  readOnly: boolean;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState>({
    numero_contrato: "",
    operating_company_id: "",
    company_id: "",
    contract_type_id: "",
    sla_policy_id: "",
    status: "active",
    starts_at: "",
    ends_at: "",
    billing_model: "hours_package",
    hours_monthly_quota: 0,
    extra_hour_price: 0,
    monthly_value: 0,
    equipment_tiers: [],
    service_items: [],

    includes_remote: false,
    includes_lab: false,
    includes_onsite: false,
    auto_renew: true,
    tipo_medicao: "mensal",
    billing_type: "invoice",
    nfse: emptyContractNfse,
    nfseParameters: emptyFiscalParameters,
    nfseLocation: "brazil",
    collection_type: "carteira",
    tipo_vencimento: "fixo",
    dia_vencimento: 1,
    description: "",
    notes: "",
    financial_category_id: "",
    cost_center_id: "",
  });
  const [selectedEquipIds, setSelectedEquipIds] = useState<string[]>([]);
  const [nfseValidationAttempt, setNfseValidationAttempt] = useState(0);
  const [contractTab, setContractTab] = useState("cadastro");
  const hydratedEquipmentLinksFor = useRef<string | null>(null);

  const { data: companies } = useQuery({
    queryKey: ["companies", "options"],
    enabled: open,
    queryFn: async () =>
      (await supabase.from("companies").select("id, name").order("name")).data ?? [],
  });
  const { data: operatingCompanies } = useQuery({
    queryKey: ["operating-companies", "contract-options"],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await db
        .from("operating_companies")
        .select(
          "id, legal_name, trade_name, nfse_simples_nacional, nfse_approximate_tax_percentage",
        )
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("legal_name");
      if (error) throw error;
      return (data ?? []) as ContractOperator[];
    },
  });
  const { data: types } = useQuery({
    queryKey: ["contract_types", "options-full"],
    enabled: open,
    queryFn: async () =>
      (await supabase.from("contract_types").select("*").order("name")).data ?? [],
  });
  const { data: slas } = useQuery({
    queryKey: ["sla_policies", "options"],
    enabled: open,
    queryFn: async () =>
      (await supabase.from("sla_policies").select("id, name").order("name")).data ?? [],
  });

  // Equipamentos disponíveis do cliente selecionado
  const { data: companyEquipments } = useQuery({
    queryKey: ["equipments", "by-company", form.company_id],
    enabled: open && Boolean(form.company_id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("equipments")
        .select("id, name, type, brand, model, serial_number, status")
        .eq("company_id", form.company_id)
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  // Vínculos existentes ao editar
  const { data: existingLinks } = useQuery({
    queryKey: ["contract_equipments", editing?.id],
    enabled: !!editing?.id && open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contract_equipments")
        .select("equipment_id")
        .eq("contract_id", editing!.id);
      if (error) throw error;
      return (data ?? []).map((r) => r.equipment_id);
    },
  });

  // Calcula valor mensal a partir da quantidade de equipamentos e das faixas
  const priceForCount = (count: number, tiers: EquipmentTier[]) => {
    const tier = tiers.find((t) => count >= t.min && count <= t.max);
    if (!tier) return 0;
    return count * Number(tier.price || 0);
  };
  const servicesTotal = (items: ServiceItem[]) =>
    items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.price || 0), 0);
  const computedMonthly =
    form.billing_model === "per_equipment"
      ? priceForCount(selectedEquipIds.length, form.equipment_tiers)
      : form.billing_model === "per_service"
        ? servicesTotal(form.service_items)
        : form.monthly_value;
  const linkedEquipmentCount =
    form.billing_model !== "per_equipment"
      ? undefined
      : !form.company_id
        ? 0
        : !companyEquipments || (editing && existingLinks === undefined)
          ? null
          : companyEquipments.filter(
              (equipment) =>
                equipment.status === "active" && selectedEquipIds.includes(equipment.id),
            ).length;

  const [categoryAllocations, setCategoryAllocations] = useState<ContractAllocation[]>([]);
  const [centerAllocations, setCenterAllocations] = useState<ContractAllocation[]>([]);
  const [categoryValid, setCategoryValid] = useState(false);
  const [centerValid, setCenterValid] = useState(false);
  useEffect(() => {
    if (!open) return;
    setCategoryAllocations(
      legacyAllocation(editing?.category_allocations, editing?.financial_category_id),
    );
    setCenterAllocations(
      legacyAllocation(editing?.cost_center_allocations, editing?.cost_center_id),
    );
    setCategoryValid(false);
    setCenterValid(false);
  }, [editing, open]);

  const save = useMutation({
    mutationFn: async (payload: z.infer<typeof schema>) => {
      const allocationIssue =
        allocationError(categoryAllocations, "categorias financeiras") ??
        allocationError(centerAllocations, "centros de custo");
      if (allocationIssue) throw new Error(allocationIssue);

      const _tid = await getMyTenantId();
      if (!_tid) throw new Error("Tenant não encontrado");
      const prof = { tenant_id: _tid };
      if (!prof?.tenant_id) throw new Error("Tenant não encontrado");
      const finalMonthly =
        payload.billing_model === "per_equipment"
          ? priceForCount(selectedEquipIds.length, payload.equipment_tiers)
          : payload.billing_model === "per_service"
            ? servicesTotal(payload.service_items)
            : payload.monthly_value;
      const values = {
        operating_company_id: payload.operating_company_id,
        company_id: payload.company_id,
        contract_type_id: payload.contract_type_id,
        sla_policy_id: payload.sla_policy_id,
        status: payload.status,
        starts_at: payload.starts_at,
        ends_at: payload.ends_at,
        tipo_medicao: payload.tipo_medicao,
        billing_type: payload.billing_type,
        ...toContractNfseValues(payload.billing_type, payload.nfse),
        nfse_tax_parameters: fiscalParametersForBilling(
          payload.billing_type,
          payload.nfseParameters,
        ),
        collection_type: payload.collection_type,
        emite_nf: payload.billing_type === "service_invoice",
        emite_boleto: payload.collection_type !== "carteira",
        tipo_vencimento: payload.tipo_vencimento,
        dia_vencimento: payload.dia_vencimento,
        billing_model: payload.billing_model,
        hours_monthly_quota:
          payload.billing_model === "hours_package" ? payload.hours_monthly_quota : 0,
        extra_hour_price: payload.extra_hour_price,
        monthly_value: finalMonthly,
        equipment_tiers: payload.billing_model === "per_equipment" ? payload.equipment_tiers : [],
        service_items: payload.billing_model === "per_service" ? payload.service_items : [],

        includes_remote: payload.includes_remote,
        includes_lab: payload.includes_lab,
        includes_onsite: payload.includes_onsite,
        auto_renew: payload.auto_renew,
        description: payload.description || null,
        notes: payload.notes || null,
        category_allocations: allocationPayload(categoryAllocations),
        cost_center_allocations: allocationPayload(centerAllocations),
      };
      let contractId: string;
      if (editing) {
        const { data, error } = await db
          .from("contracts")
          .update(values)
          .eq("id", editing.id)
          .select("id")
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("Não foi possível atualizar este contrato.");
        contractId = data.id;
      } else {
        const { data: ins, error } = await db
          .from("contracts")
          .insert({ ...values, tenant_id: prof.tenant_id })
          .select("id")
          .single();
        if (error) throw error;
        contractId = ins.id;
      }

      // Sincroniza vínculos apenas para "per_equipment"
      if (payload.billing_model === "per_equipment") {
        const { error: delErr } = await supabase
          .from("contract_equipments")
          .delete()
          .eq("contract_id", contractId);
        if (delErr) throw delErr;
        if (selectedEquipIds.length) {
          const rows = selectedEquipIds.map((eid) => ({
            tenant_id: prof.tenant_id,
            contract_id: contractId,
            equipment_id: eid,
          }));
          const { error: insErr } = await supabase.from("contract_equipments").insert(rows);
          if (insErr) throw insErr;
        }
      } else if (editing) {
        // Se mudou para pacote de horas, limpa vínculos antigos
        await supabase.from("contract_equipments").delete().eq("contract_id", contractId);
      }
    },
    onSuccess: () => {
      toast.success(editing ? "Contrato atualizado" : "Contrato criado");
      qc.invalidateQueries({ queryKey: ["contracts"] });
      qc.invalidateQueries({ queryKey: ["contract_equipments"] });
      onOpenChange(false);
    },
    onError: (e: Error) =>
      toast.error(getUserFacingError(e, "Não foi possível salvar o contrato.")),
  });
  const { reset: resetSave } = save;

  useEffect(() => {
    if (!open) return;
    resetSave();
    setNfseValidationAttempt(0);
    setContractTab("cadastro");
    setForm({
      numero_contrato: editing?.numero_contrato ?? "",
      operating_company_id: editing?.operating_company_id ?? "",
      company_id: editing?.company_id ?? "",
      contract_type_id: editing?.contract_type_id ?? "",
      sla_policy_id: editing?.sla_policy_id ?? "",
      status: editing?.status ?? "active",
      starts_at: editing?.starts_at ?? new Date().toISOString().slice(0, 10),
      ends_at:
        editing?.ends_at ??
        new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().slice(0, 10),
      billing_model: editing?.billing_model ?? "hours_package",
      hours_monthly_quota: editing?.hours_monthly_quota ?? 0,
      extra_hour_price: Number(editing?.extra_hour_price ?? 0),
      monthly_value: Number(editing?.monthly_value ?? 0),
      equipment_tiers: editing?.equipment_tiers?.length
        ? editing.equipment_tiers
        : [{ min: 1, max: 10, price: 0 }],
      service_items: editing?.service_items?.length ? editing.service_items : [],
      includes_remote: editing?.includes_remote ?? false,
      includes_lab: editing?.includes_lab ?? false,
      includes_onsite: editing?.includes_onsite ?? false,
      auto_renew: editing?.auto_renew ?? true,
      tipo_medicao: editing?.tipo_medicao ?? "mensal",
      billing_type: editing?.billing_type ?? (editing?.emite_nf ? "service_invoice" : "invoice"),
      nfseParameters: readFiscalParameters(editing?.nfse_tax_parameters),
      nfseLocation: editing?.nfse_service_country_code ? "abroad" : "brazil",
      nfse: {
        nfse_national_tax_code: editing?.nfse_national_tax_code ?? "",
        nfse_municipal_tax_code: editing?.nfse_municipal_tax_code ?? "",
        nfse_nbs_code: editing?.nfse_nbs_code ?? "",
        nfse_service_description: editing?.nfse_service_description ?? "",
        nfse_iss_incidence_municipality_code: editing?.nfse_iss_incidence_municipality_code ?? "",
        nfse_service_municipality_code: editing?.nfse_service_municipality_code ?? "",
        nfse_service_country_code: editing?.nfse_service_country_code ?? "",
        nfse_iss_taxation: editing?.nfse_iss_taxation ?? "",
        nfse_iss_withholding: editing?.nfse_iss_withholding ?? "",
      },
      collection_type:
        editing?.collection_type ?? (editing?.emite_boleto ? "boleto_inter_pj" : "carteira"),
      tipo_vencimento: editing?.tipo_vencimento ?? "fixo",
      dia_vencimento: editing?.dia_vencimento ?? 1,
      description: editing?.description ?? "",
      notes: editing?.notes ?? "",
      financial_category_id: editing?.financial_category_id ?? "",
      cost_center_id: editing?.cost_center_id ?? "",
    });
    const editingId = editing?.id ?? null;
    const cachedLinks = editingId
      ? qc.getQueryData<string[]>(["contract_equipments", editingId])
      : undefined;
    setSelectedEquipIds(cachedLinks ?? []);
    hydratedEquipmentLinksFor.current = cachedLinks ? editingId : null;
  }, [open, editing, qc, resetSave]);

  const defaultOperatingCompany = operatingCompanies?.[0]?.id;
  useEffect(() => {
    if (!open || editing || !defaultOperatingCompany) return;
    setForm((current) =>
      current.operating_company_id
        ? current
        : { ...current, operating_company_id: defaultOperatingCompany },
    );
  }, [open, editing, defaultOperatingCompany]);

  useEffect(() => {
    if (
      !open ||
      !editing?.id ||
      !existingLinks ||
      hydratedEquipmentLinksFor.current === editing.id
    ) {
      return;
    }

    setSelectedEquipIds(existingLinks);
    hydratedEquipmentLinksFor.current = editing.id;
  }, [editing?.id, existingLinks, open]);

  // Ao trocar de cliente, limpar equipamentos selecionados de outra empresa
  useEffect(() => {
    setSelectedEquipIds((prev) => {
      if (!companyEquipments) return prev;
      const allowed = new Set(companyEquipments.map((equipment) => equipment.id));
      return prev.filter((id) => allowed.has(id));
    });
  }, [companyEquipments]);

  // Herdar defaults do tipo selecionado (só ao trocar, sem sobrescrever edição existente)
  const applyTypeDefaults = (typeId: string) => {
    const t = types?.find((type) => type.id === typeId);
    if (!t) {
      setForm((f) => ({ ...f, contract_type_id: typeId }));
      return;
    }
    const equipmentTiers = equipmentTiersSchema.safeParse(t.equipment_tiers);
    const serviceItems = serviceItemsSchema.safeParse(t.service_items);
    setForm((f) => ({
      ...f,
      contract_type_id: typeId,
      billing_model: (t.billing_model as BillingModel) ?? f.billing_model,
      includes_remote: t.includes_remote ?? f.includes_remote,
      includes_lab: t.includes_lab ?? f.includes_lab,
      includes_onsite: t.includes_onsite ?? f.includes_onsite,
      equipment_tiers:
        equipmentTiers.success && equipmentTiers.data.length
          ? equipmentTiers.data
          : f.equipment_tiers,
      service_items:
        serviceItems.success && serviceItems.data.length ? serviceItems.data : f.service_items,
    }));
  };

  const addTier = () =>
    setForm((f) => ({
      ...f,
      equipment_tiers: [...f.equipment_tiers, { min: 0, max: 0, price: 0 }],
    }));
  const removeTier = (i: number) =>
    setForm((f) => ({ ...f, equipment_tiers: f.equipment_tiers.filter((_, idx) => idx !== i) }));
  const updateTier = (i: number, patch: Partial<EquipmentTier>) =>
    setForm((f) => ({
      ...f,
      equipment_tiers: f.equipment_tiers.map((t, idx) => (idx === i ? { ...t, ...patch } : t)),
    }));

  const addService = () =>
    setForm((f) => ({
      ...f,
      service_items: [
        ...f.service_items,
        { reference: "", description: "", quantity: 1, price: 0 },
      ],
    }));
  const removeService = (i: number) =>
    setForm((f) => ({ ...f, service_items: f.service_items.filter((_, idx) => idx !== i) }));
  const updateService = (i: number, patch: Partial<ServiceItem>) =>
    setForm((f) => ({
      ...f,
      service_items: f.service_items.map((s, idx) => (idx === i ? { ...s, ...patch } : s)),
    }));

  const selectedOperator =
    operatingCompanies?.find((operator) => operator.id === form.operating_company_id) ??
    (editing?.operating_company_id === form.operating_company_id
      ? editing.operating_companies
      : undefined);
  const selectedCustomer =
    companies?.find((company) => company.id === form.company_id)?.name ??
    (editing?.company_id === form.company_id ? editing.companies?.name : undefined);
  const showNfse = form.billing_type === SERVICE_INVOICE_BILLING_TYPE;
  const clearsNfse =
    !showNfse &&
    editing?.billing_type === SERVICE_INVOICE_BILLING_TYPE &&
    (Boolean(editing.nfse_tax_parameters) ||
      (Object.keys(emptyContractNfse) as (keyof ContractNfseForm)[]).some(
        (field) => editing[field],
      ));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ReadOnlyProvider readOnly={readOnly}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto text-xs sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle className="text-base">
              {readOnly ? "Visualizar contrato" : editing ? "Editar contrato" : "Novo contrato"}
            </DialogTitle>
          </DialogHeader>
          <ReadOnlyNotice show={readOnly} />
          <Tabs
            key={editing?.id ?? "new"}
            value={contractTab}
            onValueChange={(tab) => {
              setContractTab(tab);
              setNfseValidationAttempt(0);
            }}
            className="min-w-0"
          >
            <TabsList
              className={
                showNfse
                  ? "grid h-auto w-full grid-cols-3 sm:w-auto"
                  : "grid w-full grid-cols-2 sm:w-auto"
              }
            >
              <TabsTrigger value="cadastro">Cadastro</TabsTrigger>
              {showNfse && (
                <TabsTrigger
                  value="nfse"
                  className="min-h-11 whitespace-normal text-center leading-tight sm:min-h-8"
                >
                  Configuração NFS-e
                </TabsTrigger>
              )}
              <TabsTrigger
                value="medicoes"
                className="min-h-11 whitespace-normal text-center leading-tight sm:min-h-8"
                disabled={!editing}
              >
                Histórico de Medições
              </TabsTrigger>
            </TabsList>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (readOnly || save.isPending) return;
                const r = schema.safeParse({
                  ...form,
                  nfse: showNfse ? form.nfse : emptyContractNfse,
                  nfseParameters: showNfse ? form.nfseParameters : emptyFiscalParameters,
                  contract_type_id: form.contract_type_id || null,
                  sla_policy_id: form.sla_policy_id || null,
                  financial_category_id: form.financial_category_id || null,
                  cost_center_id: form.cost_center_id || null,
                });
                if (!r.success) {
                  if (["nfse", "nfseParameters"].includes(String(r.error.issues[0]?.path[0]))) {
                    setNfseValidationAttempt((attempt) => attempt + 1);
                    setContractTab("nfse");
                  } else {
                    setContractTab("cadastro");
                    toast.error(getValidationErrorMessage(r.error));
                  }
                  return;
                }
                if (
                  r.data.billing_model === "per_equipment" &&
                  r.data.equipment_tiers.length === 0
                ) {
                  toast.error("Adicione ao menos uma faixa de equipamentos");
                  return;
                }
                if (r.data.billing_model === "per_service" && r.data.service_items.length === 0) {
                  toast.error("Adicione ao menos um serviço");
                  return;
                }

                save.mutate(r.data);
              }}
            >
              <TabsContent
                value="cadastro"
                className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4 [&_label]:text-[11px] [&_input]:h-8 [&_input]:text-xs [&_button[role=combobox]]:h-8 [&_button[role=combobox]]:text-xs"
              >
                <div>
                  <Label>Número do contrato</Label>
                  <Input
                    value={form.numero_contrato}
                    placeholder="Gerado automaticamente"
                    readOnly
                    className="font-mono"
                  />
                </div>
                <div>
                  <Label>Tipo de medição *</Label>
                  <Select
                    value={form.tipo_medicao}
                    onValueChange={(value) =>
                      setForm({ ...form, tipo_medicao: value as MeasurementFrequency })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mensal">Mensal</SelectItem>
                      <SelectItem value="trimestral">Trimestral</SelectItem>
                      <SelectItem value="semestral">Semestral</SelectItem>
                      <SelectItem value="anual">Anual</SelectItem>
                      <SelectItem value="unica">Única</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Dia do vencimento *</Label>
                  <Input
                    type="number"
                    min={1}
                    max={31}
                    value={form.dia_vencimento}
                    onChange={(event) =>
                      setForm({ ...form, dia_vencimento: Number(event.target.value) })
                    }
                  />
                </div>
                <fieldset className="rounded-md border px-3 py-2">
                  <legend className="px-1 text-[11px] font-medium">Regra de vencimento</legend>
                  <RadioGroup
                    value={form.tipo_vencimento}
                    onValueChange={(value) =>
                      setForm({ ...form, tipo_vencimento: value as DueType })
                    }
                    disabled={readOnly}
                    className="grid grid-cols-2 gap-3"
                  >
                    <label className="flex items-center gap-2">
                      <RadioGroupItem value="fixo" /> Fixo
                    </label>
                    <label className="flex items-center gap-2">
                      <RadioGroupItem value="util" /> Útil
                    </label>
                  </RadioGroup>
                </fieldset>

                <p className="text-[11px] leading-relaxed text-muted-foreground sm:col-span-2 lg:col-span-4">
                  {form.tipo_vencimento === "fixo"
                    ? "Fixo: vence no dia informado dentro do mês da competência. Em meses mais curtos, usa o último dia."
                    : "Útil: vence no N-ésimo dia útil contado desde o início do mês da competência, desconsiderando fins de semana e feriados."}
                </p>

                <div className="sm:col-span-1 lg:col-span-2">
                  <Label htmlFor="contract-billing-type">Tipo de faturamento *</Label>
                  <Select
                    value={form.billing_type}
                    onValueChange={(value) =>
                      setForm({ ...form, billing_type: value as BillingType })
                    }
                    disabled={readOnly || save.isPending}
                  >
                    <SelectTrigger id="contract-billing-type">
                      <SelectValue placeholder="Selecione o tipo de faturamento" />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(billingTypeLabel).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-1 lg:col-span-2">
                  <Label>Tipo de cobrança *</Label>
                  <Select
                    value={form.collection_type}
                    onValueChange={(value) =>
                      setForm({ ...form, collection_type: value as CollectionType })
                    }
                    disabled={readOnly}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione o tipo de cobrança" />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(collectionTypeLabel).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {clearsNfse && (
                  <p role="status" className="col-span-full rounded-md bg-muted p-2 text-xs">
                    Ao salvar este tipo de faturamento, os dados da pré-configuração de NFS-e serão
                    apagados.
                  </p>
                )}

                <div className="sm:col-span-2 lg:col-span-4">
                  <Label>Empresa operadora *</Label>
                  <Select
                    value={form.operating_company_id}
                    onValueChange={(v) => {
                      setCategoryAllocations([]);
                      setCenterAllocations([]);
                      setForm({
                        ...form,
                        operating_company_id: v,
                        financial_category_id: "",
                        cost_center_id: "",
                      });
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione uma empresa operadora" />
                    </SelectTrigger>
                    <SelectContent>
                      {operatingCompanies?.map((company) => (
                        <SelectItem key={company.id} value={company.id}>
                          {company.trade_name || company.legal_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="sm:col-span-2 lg:col-span-4">
                  <div className="grid gap-3 lg:grid-cols-2">
                    <ContractAllocationEditor
                      companyId={form.operating_company_id}
                      direction="inflow"
                      dimension="category"
                      value={categoryAllocations}
                      onChange={setCategoryAllocations}
                      onValidityChange={setCategoryValid}
                      disabled={readOnly || save.isPending}
                    />
                    <ContractAllocationEditor
                      companyId={form.operating_company_id}
                      direction="inflow"
                      dimension="cost_center"
                      value={centerAllocations}
                      onChange={setCenterAllocations}
                      onValidityChange={setCenterValid}
                      disabled={readOnly || save.isPending}
                    />
                  </div>
                </div>

                <div className="sm:col-span-2 lg:col-span-4">
                  <Label>Cliente *</Label>
                  <Select
                    value={form.company_id}
                    onValueChange={(v) => setForm({ ...form, company_id: v })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione…" />
                    </SelectTrigger>
                    <SelectContent>
                      {companies?.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label>Tipo de contrato</Label>
                  <Select
                    value={form.contract_type_id || NONE}
                    onValueChange={(v) => applyTypeDefaults(v === NONE ? "" : v)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Nenhum" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Nenhum</SelectItem>
                      {types?.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>SLA</Label>
                  <Select
                    value={form.sla_policy_id || NONE}
                    onValueChange={(v) => setForm({ ...form, sla_policy_id: v === NONE ? "" : v })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Nenhum" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Nenhum</SelectItem>
                      {slas?.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Modelo de cobrança *</Label>
                  <Select
                    value={form.billing_model}
                    onValueChange={(v) => setForm({ ...form, billing_model: v as BillingModel })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="hours_package">Pacote de horas</SelectItem>
                      <SelectItem value="per_equipment">Por equipamento vinculado</SelectItem>
                      <SelectItem value="per_service">Por serviço vinculado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Status</Label>
                  <Select
                    value={form.status}
                    onValueChange={(v) => setForm({ ...form, status: v as Contract["status"] })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Ativo</SelectItem>
                      <SelectItem value="suspended">Suspenso</SelectItem>
                      <SelectItem value="expired">Expirado</SelectItem>
                      <SelectItem value="cancelled">Cancelado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label>Início *</Label>
                  <Input
                    type="date"
                    value={form.starts_at}
                    onChange={(e) => setForm({ ...form, starts_at: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Fim *</Label>
                  <Input
                    type="date"
                    value={form.ends_at}
                    onChange={(e) => setForm({ ...form, ends_at: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Valor hora extra (R$)</Label>
                  <CurrencyInput
                    value={form.extra_hour_price}
                    onValueChange={(value) =>
                      setForm({ ...form, extra_hour_price: Number(value || 0) })
                    }
                  />
                </div>
                <div className="flex h-[52px] items-center justify-between rounded-md border px-3">
                  <Label htmlFor="contract-auto-renew" className="text-[11px]">
                    Renovação auto.
                  </Label>
                  <Switch
                    id="contract-auto-renew"
                    checked={form.auto_renew}
                    onCheckedChange={(v) => setForm({ ...form, auto_renew: v })}
                  />
                </div>

                {form.billing_model === "hours_package" ? (
                  <>
                    <div>
                      <Label>Horas/mês</Label>
                      <Input
                        type="number"
                        min={0}
                        value={form.hours_monthly_quota}
                        onChange={(e) =>
                          setForm({ ...form, hours_monthly_quota: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="sm:col-span-2 lg:col-span-3">
                      <Label>Valor mensal (R$)</Label>
                      <CurrencyInput
                        value={form.monthly_value}
                        onValueChange={(value) =>
                          setForm({ ...form, monthly_value: Number(value || 0) })
                        }
                      />
                    </div>
                  </>
                ) : form.billing_model === "per_service" ? (
                  <div className="space-y-2 rounded-md border p-3 sm:col-span-2 lg:col-span-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label className="text-[11px] font-medium">
                        Serviços vinculados ao contrato
                      </Label>
                      <div className="flex items-center gap-3">
                        <span className="text-[11px] text-muted-foreground">
                          Valor mensal:{" "}
                          <span className="font-medium text-foreground">
                            {formatCurrency(computedMonthly)}
                          </span>
                        </span>
                        {!readOnly && (
                          <Button type="button" size="sm" variant="outline" onClick={addService}>
                            <Plus className="h-3 w-3 mr-1" /> Adicionar serviços
                          </Button>
                        )}
                      </div>
                    </div>
                    {form.service_items.length === 0 && (
                      <div className="text-[11px] text-muted-foreground">
                        Nenhum serviço adicionado.
                      </div>
                    )}
                    {form.service_items.map((s, i) => (
                      <div
                        key={i}
                        className="grid grid-cols-1 items-end gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_2fr_0.8fr_1fr_auto]"
                      >
                        <div>
                          <Label>Referência</Label>
                          <Input
                            value={s.reference}
                            onChange={(e) => updateService(i, { reference: e.target.value })}
                          />
                        </div>
                        <div>
                          <Label>Descrição</Label>
                          <Input
                            value={s.description}
                            onChange={(e) => updateService(i, { description: e.target.value })}
                          />
                        </div>
                        <div>
                          <Label>Quantidade</Label>
                          <QuantityInput
                            value={s.quantity}
                            onValueChange={(value) =>
                              updateService(i, { quantity: Number(value || 0) })
                            }
                          />
                        </div>
                        <div>
                          <Label>Valor unitário (R$)</Label>
                          <CurrencyInput
                            value={s.price}
                            onValueChange={(value) =>
                              updateService(i, { price: Number(value || 0) })
                            }
                          />
                        </div>
                        {!readOnly && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeService(i)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2 rounded-md border p-3 sm:col-span-2 lg:col-span-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label className="text-[11px] font-medium">
                        Faixas por quantidade de equipamentos
                      </Label>
                      {!readOnly && (
                        <Button type="button" size="sm" variant="outline" onClick={addTier}>
                          <Plus className="h-3 w-3 mr-1" /> Adicionar faixa
                        </Button>
                      )}
                    </div>
                    {form.equipment_tiers.length === 0 && (
                      <div className="text-[11px] text-muted-foreground">
                        Nenhuma faixa cadastrada.
                      </div>
                    )}
                    {form.equipment_tiers.map((t, i) => (
                      <div
                        key={i}
                        className="grid grid-cols-1 items-end gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]"
                      >
                        <div>
                          <Label>De</Label>
                          <Input
                            type="number"
                            min={0}
                            value={t.min}
                            onChange={(e) => updateTier(i, { min: Number(e.target.value) })}
                          />
                        </div>
                        <div>
                          <Label>Até</Label>
                          <Input
                            type="number"
                            min={0}
                            value={t.max}
                            onChange={(e) => updateTier(i, { max: Number(e.target.value) })}
                          />
                        </div>
                        <div>
                          <Label>Valor (R$)</Label>
                          <CurrencyInput
                            value={t.price}
                            onValueChange={(value) => updateTier(i, { price: Number(value || 0) })}
                          />
                        </div>
                        {!readOnly && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeTier(i)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {form.billing_model === "per_equipment" && (
                  <div className="space-y-2 rounded-md border p-3 sm:col-span-2 lg:col-span-4">
                    <div className="flex items-center justify-between">
                      <Label className="text-[11px] font-medium">
                        Equipamentos vinculados ao contrato
                        {form.company_id ? "" : " (selecione um cliente primeiro)"}
                      </Label>
                      <div className="text-[11px] text-muted-foreground">
                        {selectedEquipIds.length} selecionado(s) · Valor mensal:{" "}
                        <span className="font-medium text-foreground">
                          {formatCurrency(computedMonthly)}
                        </span>
                      </div>
                    </div>
                    {!form.company_id ? null : !companyEquipments?.length ? (
                      <div className="text-[11px] text-muted-foreground">
                        Nenhum equipamento cadastrado para este cliente.
                      </div>
                    ) : (
                      <div className="max-h-56 overflow-y-auto border rounded-md divide-y">
                        {companyEquipments.map((eq) => {
                          const checked = selectedEquipIds.includes(eq.id);
                          return (
                            <label
                              key={eq.id}
                              className="flex items-center gap-2 px-2 py-1.5 hover:bg-muted/40 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                disabled={readOnly}
                                checked={checked}
                                onChange={(e) => {
                                  setSelectedEquipIds((prev) =>
                                    e.target.checked
                                      ? [...prev, eq.id]
                                      : prev.filter((id) => id !== eq.id),
                                  );
                                }}
                              />
                              <div className="flex-1">
                                <div className="text-[12px] font-medium">{eq.name}</div>
                                <div className="text-[10px] text-muted-foreground">
                                  {[eq.type, eq.brand, eq.model, eq.serial_number]
                                    .filter(Boolean)
                                    .join(" · ") || "-"}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                    {selectedEquipIds.length > 0 &&
                      !form.equipment_tiers.some(
                        (t) => selectedEquipIds.length >= t.min && selectedEquipIds.length <= t.max,
                      ) && (
                        <div className="text-[11px] text-destructive">
                          A quantidade selecionada ({selectedEquipIds.length}) não se enquadra em
                          nenhuma faixa cadastrada.
                        </div>
                      )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-3 lg:col-span-4">
                  <label className="flex items-center justify-between rounded-md border px-3 py-2">
                    <span>Suporte remoto</span>
                    <Switch
                      checked={form.includes_remote}
                      onCheckedChange={(v) => setForm({ ...form, includes_remote: v })}
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-md border px-3 py-2">
                    <span>Laboratório</span>
                    <Switch
                      checked={form.includes_lab}
                      onCheckedChange={(v) => setForm({ ...form, includes_lab: v })}
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-md border px-3 py-2">
                    <span>Visita técnica</span>
                    <Switch
                      checked={form.includes_onsite}
                      onCheckedChange={(v) => setForm({ ...form, includes_onsite: v })}
                    />
                  </label>
                </div>

                <div className="sm:col-span-2 lg:col-span-4">
                  <Label>Descrição do contrato</Label>
                  <Textarea
                    rows={3}
                    placeholder="Resumo exibido ao abrir tickets (sistema e portal). Ex.: escopo atendido, janelas, exclusões."
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-4">
                  <Label>Observações</Label>
                  <RichTextEditor
                    value={form.notes}
                    onChange={(html) => setForm({ ...form, notes: html })}
                  />
                </div>
              </TabsContent>
              {showNfse && (
                <TabsContent value="nfse">
                  <ContractNfseFields
                    key={editing?.id ?? "new"}
                    value={form.nfse}
                    linkedEquipmentCount={linkedEquipmentCount}
                    operator={selectedOperator?.legal_name}
                    operatorRegime={
                      selectedOperator?.nfse_simples_nacional
                        ? nfseRegimes[selectedOperator.nfse_simples_nacional]
                        : undefined
                    }
                    operatorPercentage={selectedOperator?.nfse_approximate_tax_percentage ?? null}
                    customer={selectedCustomer}
                    parameters={form.nfseParameters}
                    onParameterChange={(field, value) =>
                      setForm((current) => ({
                        ...current,
                        nfseParameters: {
                          ...current.nfseParameters,
                          [field]: value,
                          ...(field === "issSuspension" && !value
                            ? { issSuspensionProcess: "" }
                            : {}),
                        },
                      }))
                    }
                    location={form.nfseLocation}
                    onLocationChange={(location) =>
                      setForm((current) => ({
                        ...current,
                        nfseLocation: location,
                        nfse: {
                          ...current.nfse,
                          ...(location === "brazil"
                            ? { nfse_service_country_code: "" }
                            : { nfse_service_municipality_code: "" }),
                        },
                      }))
                    }
                    onChange={(patch) =>
                      setForm((current) => ({
                        ...current,
                        nfse: applyContractNfsePatch(current.nfse, patch),
                      }))
                    }
                    disabled={readOnly || save.isPending}
                    validationAttempt={nfseValidationAttempt}
                  />
                </TabsContent>
              )}
              {save.error && (
                <p
                  role="alert"
                  className="col-span-full rounded-md border border-destructive/40 p-2 text-xs text-destructive"
                >
                  {getUserFacingError(save.error, "Não foi possível salvar o contrato.")}
                </p>
              )}
              {contractTab !== "medicoes" && (
                <DialogFooter>
                  <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                    {readOnly ? "Fechar" : "Cancelar"}
                  </Button>
                  {!readOnly && (
                    <Button
                      type="submit"
                      disabled={save.isPending || !categoryValid || !centerValid}
                    >
                      {save.isPending ? "Salvando…" : "Salvar"}
                    </Button>
                  )}
                </DialogFooter>
              )}
            </form>
            {editing && (
              <TabsContent value="medicoes">
                <ContractMeasurements
                  contractId={editing.id}
                  contractNumber={editing.numero_contrato}
                  canGenerate={!readOnly}
                />
              </TabsContent>
            )}
          </Tabs>
        </DialogContent>
      </ReadOnlyProvider>
    </Dialog>
  );
}
