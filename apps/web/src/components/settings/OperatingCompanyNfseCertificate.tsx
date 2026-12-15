import { useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { useAuth } from "@/lib/auth";
import { backendClient } from "@/lib/backend-client";
import { getUserFacingError } from "@/lib/user-facing-error";

type CertificateStatus = {
  status: "ausente" | "configurado" | "vencido" | "cnpj_divergente";
  expiresAt: string | null;
};

const statusLabel: Record<CertificateStatus["status"], string> = {
  ausente: "Sem certificado",
  configurado: "Configurado",
  vencido: "Vencido",
  cnpj_divergente: "CNPJ divergente",
};

export function OperatingCompanyNfseCertificate({
  companyId,
  readOnly,
}: {
  companyId: string;
  readOnly: boolean;
}) {
  const id = useId();
  const { user } = useAuth();
  const cache = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const path = "/operating-companies/" + companyId + "/nfse-certificate";
  const key = ["operating-company-nfse-certificate", user?.tenantId, companyId] as const;
  const status = useQuery({
    queryKey: key,
    queryFn: () => backendClient.get<CertificateStatus>(path),
    enabled: Boolean(user),
  });

  const save = useMutation({
    mutationFn: async () => {
      const file = fileInput.current?.files?.[0];
      const input = passwordInput.current;
      if (!file || !input?.value) throw new Error("Selecione o arquivo A1 e informe a senha.");
      if (!/\.(pfx|p12)$/i.test(file.name) || file.size > 64 * 1024) {
        throw new Error("Selecione um arquivo .pfx ou .p12 de até 64 KB.");
      }
      const password = input.value;
      input.value = "";
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
        return await backendClient.post<CertificateStatus>(path, { file: btoa(binary), password });
      } finally {
        bytes.fill(0);
      }
    },
    onSuccess: (data) => {
      if (fileInput.current) fileInput.current.value = "";
      remove.reset();
      cache.setQueryData(key, data);
    },
  });

  const remove = useMutation({
    mutationFn: () => backendClient.delete(path),
    onSuccess: () => {
      save.reset();
      cache.setQueryData<CertificateStatus>(key, { status: "ausente", expiresAt: null });
      setConfirmRemove(false);
    },
  });

  const configured = status.data && status.data.status !== "ausente";
  const busy = save.isPending || remove.isPending;

  return (
    <section aria-labelledby={id + "-title"} className="space-y-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id + "-title"} className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck aria-hidden className="size-4 text-primary" />
          Certificado digital A1
        </h3>
        {!status.isError && status.data && (
          <Badge variant="outline">{statusLabel[status.data.status]}</Badge>
        )}
      </div>

      {status.isPending && (
        <p role="status" className="text-sm">
          Consultando certificado…
        </p>
      )}
      {status.isError && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            Não foi possível consultar o certificado.
          </p>
          <Button type="button" variant="outline" onClick={() => void status.refetch()}>
            Tentar novamente
          </Button>
        </div>
      )}
      {status.data?.expiresAt && (
        <p className="text-sm text-muted-foreground">
          Validade:{" "}
          {new Date(status.data.expiresAt).toLocaleString("pt-BR", {
            dateStyle: "short",
            timeStyle: "short",
            timeZone: "America/Sao_Paulo",
          })}
        </p>
      )}
      {!readOnly && status.isSuccess && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor={id + "-file"}>Arquivo .pfx ou .p12</Label>
              <Input
                id={id + "-file"}
                ref={fileInput}
                type="file"
                accept=".pfx,.p12"
                disabled={busy}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor={id + "-password"}>Senha do certificado</Label>
              <Input
                id={id + "-password"}
                ref={passwordInput}
                type="password"
                autoComplete="new-password"
                maxLength={256}
                disabled={busy}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            O arquivo e a senha são criptografados no servidor.
          </p>
          {save.isError && (
            <p role="alert" className="text-sm text-destructive">
              {getUserFacingError(save.error, "Não foi possível salvar o certificado.")}
            </p>
          )}
          {save.isSuccess && !remove.isSuccess && (
            <p role="status" className="text-sm">
              Certificado salvo.
            </p>
          )}
          {remove.isSuccess && !configured && (
            <p role="status" className="text-sm">
              Certificado excluído.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={() => save.mutate()}>
              {save.isPending
                ? "Salvando…"
                : configured
                  ? "Substituir certificado"
                  : "Salvar certificado"}
            </Button>
            {configured && (
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  remove.reset();
                  setConfirmRemove(true);
                }}
              >
                Excluir certificado
              </Button>
            )}
          </div>
          <AlertDialog
            open={confirmRemove}
            onOpenChange={(open) => !busy && setConfirmRemove(open)}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Excluir certificado A1?</AlertDialogTitle>
                <AlertDialogDescription>
                  Será necessário cadastrar um certificado para emitir NFS-e com esta empresa.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {remove.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {getUserFacingError(remove.error, "Não foi possível excluir o certificado.")}
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  disabled={busy}
                  onClick={(event) => {
                    event.preventDefault();
                    remove.mutate();
                  }}
                >
                  {remove.isPending ? "Excluindo…" : "Excluir certificado"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </section>
  );
}
