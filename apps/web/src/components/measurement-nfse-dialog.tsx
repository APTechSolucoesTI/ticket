import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { Input } from "@/components/ui/input";
import { backendClient } from "@/lib/backend-client";
import { downloadNfsePdf, downloadNfseXml, nfseConsultationUrl } from "@/lib/nfse-download";
import type { Tables } from "@apticket/shared-types/database";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import {
  contractNfseSchema,
  emptyContractNfse,
  getMissingContractNfseFields,
  SERVICE_INVOICE_BILLING_TYPE,
} from "@/lib/contract-nfse";
import { linkedEquipmentQuantityToken, renderNfseDescription } from "@/lib/contract-nfse-details";

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

type Props = {
  contractId: string;
  measurement: Pick<
    Tables<"medicoes_contrato">,
    "id" | "competencia" | "data_vencimento" | "valor_total" | "modelo_cobranca"
  >;
  onClose: () => void;
  canEmit: boolean;
};

type Environment = "producao" | "homologacao";
type Issuance = { status: string; dpsId: string; chave: string | null };

export function MeasurementNfseDialog({ contractId, measurement, onClose, canEmit }: Props) {
  const [environment, setEnvironment] = useState<Environment>("producao");
  const [issuerMunicipality, setIssuerMunicipality] = useState("");
  const [approximateRate, setApproximateRate] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [confirmProduction, setConfirmProduction] = useState(false);
  const [omitMunicipalTaxCode, setOmitMunicipalTaxCode] = useState(false);
  const qr = useRef<HTMLCanvasElement>(null);
  const path = `/measurements/${measurement.id}/nfse/${environment}`;
  const issuance = useQuery({
    queryKey: ["measurement-nfse", measurement.id, environment],
    queryFn: () => backendClient.get<Issuance | null>(path),
  });
  const emission = useMutation({
    mutationFn: () =>
      backendClient.post<{
        dpsId: string;
        submitted: boolean;
        result?: { status: string; chave?: string; message?: string | null };
      }>(path, {
        issuerMunicipality,
        approximateRate: Number(approximateRate.replace(",", ".")).toFixed(2),
        confirmSimpleNational: confirmed,
        confirmNoPisCofinsWithholding: confirmed,
        confirmProduction: environment === "producao" && confirmProduction,
        omitMunicipalTaxCode: environment === "homologacao" && omitMunicipalTaxCode,
      }),
    onSettled: () => issuance.refetch(),
  });
  const authorizedKey = issuance.data?.status === "autorizada" ? issuance.data.chave : null;
  const pending = authorizedKey ? null : issuance.data;
  const download = useMutation({
    mutationFn: async (format: "xml" | "pdf") => {
      const document = await backendClient.get<{ xml: string; chave: string }>(path + "/xml");
      if (document.chave !== authorizedKey)
        throw new Error("A chave de acesso da nota foi alterada.");
      if (format === "xml") {
        downloadNfseXml(document.xml, document.chave);
      } else {
        if (!qr.current) throw new Error("Código de consulta da nota indisponível.");
        await downloadNfsePdf(document.xml, document.chave, environment, qr.current.toDataURL());
      }
    },
  });
  const configuration = useQuery({
    queryKey: ["contract-nfse-review", contractId],
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contracts")
        .select(
          "billing_type, nfse_national_tax_code, nfse_municipal_tax_code, nfse_nbs_code, nfse_service_description, nfse_service_municipality_code, nfse_service_country_code, nfse_iss_incidence_municipality_code, nfse_iss_taxation, nfse_iss_withholding",
        )
        .eq("id", contractId)
        .is("deleted_at", null)
        .single();
      if (error) throw error;
      return data;
    },
  });

  const row = configuration.data;
  const form = {
    ...emptyContractNfse,
    ...Object.fromEntries(Object.entries(row ?? {}).filter(([, value]) => value !== null)),
  };
  const parsed = contractNfseSchema.safeParse(form);
  const errors = parsed.success
    ? getMissingContractNfseFields(
        parsed.data,
        parsed.data.nfse_service_country_code ? "abroad" : "brazil",
      ).map(([, message]) => message)
    : parsed.error.issues.map(({ message }) => message);

  const [year, month] = measurement.competencia.split("-");
  const competence = [month, year].join("/");
  const amount = currency.format(Number(measurement.valor_total));
  const usesLinkedQuantity =
    canEmit &&
    !authorizedKey &&
    measurement.modelo_cobranca === "per_equipment" &&
    form.nfse_service_description.includes(linkedEquipmentQuantityToken);
  const linkedQuantity = useQuery({
    queryKey: ["measurement-nfse", measurement.id, "linked-equipment-count"],
    enabled: usesLinkedQuantity,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("medicao_itens")
        .select("id", { count: "exact", head: true })
        .eq("medicao_id", measurement.id)
        .eq("tipo_item", "equipamento");
      if (error || count === null) {
        throw new Error("Não foi possível consultar a quantidade vinculada.");
      }
      return count;
    },
  });
  const description = renderNfseDescription(form.nfse_service_description, {
    COMPETENCIA: competence,
    VENCIMENTO: measurement.data_vencimento.split("-").reverse().join("/"),
    VALOR_MEDICAO: amount,
    QTDE_VINCULADA: usesLinkedQuantity ? linkedQuantity.data?.toString() : "",
  });
  const showForm =
    canEmit &&
    issuance.isSuccess &&
    !authorizedKey &&
    row?.billing_type === SERVICE_INVOICE_BILLING_TYPE &&
    (!usesLinkedQuantity || linkedQuantity.isSuccess) &&
    errors.length === 0;

  return (
    <Dialog open onOpenChange={(open) => !open && !emission.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{canEmit ? "Emitir NFS-e" : "Documentos da NFS-e"}</DialogTitle>
          <DialogDescription>Confira os dados da medição aprovada e do contrato.</DialogDescription>
        </DialogHeader>
        <label className="grid gap-1 text-sm">
          Ambiente da emissão
          <select
            className="h-10 rounded-md border border-input bg-background px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={environment}
            disabled={emission.isPending || download.isPending}
            onChange={(event) => {
              setEnvironment(event.target.value === "producao" ? "producao" : "homologacao");
              setConfirmProduction(false);
              emission.reset();
              download.reset();
            }}
          >
            <option value="producao">Produção</option>
            <option value="homologacao">Homologação</option>
          </select>
        </label>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">Competência</dt>
            <dd className="font-medium">{competence}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Valor da medição</dt>
            <dd className="font-medium tabular-nums">{amount}</dd>
          </div>
        </dl>
        {issuance.isPending && (
          <p role="status" className="text-sm">
            Consultando emissão…
          </p>
        )}
        {issuance.isError && (
          <div className="space-y-2 text-sm">
            <p role="alert">Não foi possível consultar a emissão.</p>
            <Button variant="outline" onClick={() => void issuance.refetch()}>
              Tentar novamente
            </Button>
          </div>
        )}
        {authorizedKey && (
          <div className="grid gap-2 text-sm">
            <p role="status" className="break-all">
              NFS-e autorizada. Chave {authorizedKey}.
            </p>
            <QRCodeCanvas
              ref={qr}
              value={nfseConsultationUrl(authorizedKey, environment)}
              size={256}
              marginSize={4}
              hidden
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={download.isPending}
                onClick={() => download.mutate("xml")}
              >
                Baixar XML
              </Button>
              <Button
                variant="outline"
                disabled={download.isPending}
                onClick={() => download.mutate("pdf")}
              >
                Baixar PDF
              </Button>
            </div>
            {download.error && (
              <p role="alert" className="text-destructive">
                {download.error.message}
              </p>
            )}
          </div>
        )}
        {pending && pending.status !== "rejeitada" && (
          <p role="status" className="break-all text-sm">
            DPS {pending.dpsId} reservada. Consulte a SEFIN pela opção abaixo.
          </p>
        )}
        {issuance.data?.status === "rejeitada" && (
          <p role="alert" className="text-sm text-destructive">
            {emission.data?.result?.message ??
              "A SEFIN rejeitou a DPS. Revise os dados fiscais antes de reenviar."}
          </p>
        )}
        {canEmit &&
          !authorizedKey &&
          (configuration.isFetching ? (
            <p role="status" className="text-sm text-muted-foreground">
              Consultando a configuração fiscal…
            </p>
          ) : configuration.isError ? (
            <div className="space-y-2 text-sm">
              <p role="alert">Não foi possível consultar a configuração fiscal do contrato.</p>
              <Button type="button" variant="outline" onClick={() => void configuration.refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : row?.billing_type !== SERVICE_INVOICE_BILLING_TYPE ? (
            <p role="alert" className="text-sm text-destructive">
              O contrato precisa estar configurado para emitir nota fiscal de serviço.
            </p>
          ) : errors.length > 0 ? (
            <div
              role="alert"
              className="space-y-1 rounded-md border border-destructive/40 p-3 text-sm"
            >
              <p className="font-medium">Revise a aba Configuração NFS-e do contrato.</p>
              <ul className="list-disc space-y-1 pl-5">
                {errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          ) : usesLinkedQuantity && linkedQuantity.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Consultando os equipamentos da medição…
            </p>
          ) : usesLinkedQuantity && linkedQuantity.isError ? (
            <div className="space-y-2 text-sm">
              <p role="alert">Não foi possível consultar os equipamentos da medição.</p>
              <Button type="button" variant="outline" onClick={() => void linkedQuantity.refetch()}>
                Tentar novamente
              </Button>
            </div>
          ) : (
            <dl className="grid gap-3 rounded-md border p-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Código de Tributação Nacional</dt>
                <dd className="font-medium">{form.nfse_national_tax_code}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Item da NBS</dt>
                <dd className="font-medium">{form.nfse_nbs_code}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Descrição do serviço</dt>
                <dd className="whitespace-pre-wrap break-words">{description}</dd>
              </div>
            </dl>
          ))}
        {showForm && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              IBGE do município do emitente
              <Input
                inputMode="numeric"
                maxLength={7}
                value={issuerMunicipality}
                onChange={(e) => setIssuerMunicipality(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Alíquota aproximada do Simples Nacional (%)
              <Input
                inputMode="decimal"
                value={approximateRate}
                onChange={(e) => setApproximateRate(e.target.value)}
              />
            </label>
            <label className="flex items-start gap-2 text-sm sm:col-span-2">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              Confirmo o regime ME/EPP com apuração pelo Simples Nacional, sem regime especial ou
              retenção de PIS/Cofins.
            </label>
            {environment === "producao" && (
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  checked={confirmProduction}
                  onChange={(e) => setConfirmProduction(e.target.checked)}
                />
                Confirmo a emissão em produção e que esta competência ainda não foi faturada em
                outro emissor.
              </label>
            )}
            {environment === "homologacao" && form.nfse_municipal_tax_code && (
              <label className="flex items-start gap-2 text-sm sm:col-span-2">
                <input
                  type="checkbox"
                  checked={omitMunicipalTaxCode}
                  onChange={(e) => setOmitMunicipalTaxCode(e.target.checked)}
                />
                Enviar sem código de tributação municipal em homologação
              </label>
            )}
          </div>
        )}
        {emission.error && (
          <p role="alert" className="text-sm text-destructive">
            {emission.error.message}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={emission.isPending}>
            Fechar
          </Button>
          {showForm && (
            <Button
              type="button"
              onClick={() => emission.mutate()}
              disabled={
                emission.isPending ||
                configuration.isFetching ||
                configuration.isError ||
                row?.billing_type !== SERVICE_INVOICE_BILLING_TYPE ||
                errors.length > 0 ||
                !confirmed ||
                (environment === "producao" && !confirmProduction) ||
                !/^\d{7}$/.test(issuerMunicipality) ||
                !/^\d{1,3}([.,]\d{1,2})?$/.test(approximateRate)
              }
            >
              {emission.isPending
                ? "Processando…"
                : issuance.data?.status === "rejeitada"
                  ? "Reenviar DPS corrigida"
                  : pending
                    ? "Consultar SEFIN"
                    : environment === "producao"
                      ? "Emitir em produção"
                      : "Emitir em homologação"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
