import { BadRequestException } from '@nestjs/common';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { Socket } from 'node:net';
import { createSecureContext, TLSSocket } from 'node:tls';
import forge from 'node-forge';

const cnpjOid = '2.16.76.1.3.3';

function list(node: forge.asn1.Asn1 | undefined) {
  return Array.isArray(node?.value) ? node.value : [];
}

function readTaxId(certificate: X509Certificate) {
  const parsed = forge.pki.certificateFromAsn1(
    forge.asn1.fromDer(certificate.raw.toString('binary')),
  );
  const extension = parsed.getExtension('subjectAltName') as {
    value?: unknown;
  } | null;
  if (typeof extension?.value !== 'string') return null;

  const names = forge.asn1.fromDer(extension.value);
  const identities = new Set<string>();
  for (const name of list(names)) {
    if (
      name.tagClass !== forge.asn1.Class.CONTEXT_SPECIFIC ||
      Number(name.type) !== 0
    )
      continue;
    const [oid, value] = list(name);
    if (
      oid?.tagClass !== forge.asn1.Class.UNIVERSAL ||
      oid.type !== forge.asn1.Type.OID ||
      typeof oid.value !== 'string' ||
      forge.asn1.derToOid(oid.value) !== cnpjOid
    )
      continue;
    const [identity] = list(value);
    if (
      typeof identity?.value === 'string' &&
      /^[0-9A-Z]{12}[0-9]{2}$/.test(identity.value)
    ) {
      identities.add(identity.value);
    }
  }
  return identities.size === 1 ? [...identities][0] : null;
}

function openCertificate(file: Buffer, password: string) {
  let context: ReturnType<typeof createSecureContext>;
  try {
    context = createSecureContext({ pfx: file, passphrase: password });
  } catch (error) {
    if (!(error instanceof Error) || !/unsupported/i.test(error.message))
      throw error;

    // Older Windows exports can encrypt certificate bags with RC2.
    const asn1 = forge.asn1.fromDer(file.toString('binary'));
    if (list(asn1).length !== 3) throw error;
    const pfx = forge.pkcs12.pkcs12FromAsn1(asn1, true, password);
    const oids = forge.pki.oids;
    const keys = [oids.keyBag, oids.pkcs8ShroudedKeyBag].flatMap(
      (bagType) => pfx.getBags({ bagType })[bagType] ?? [],
    );
    const [key] = keys;
    if (keys.length !== 1 || !key?.key) throw error;
    const privateKey = createPrivateKey(forge.pki.privateKeyToPem(key.key));
    const certificates = (
      pfx.getBags({ bagType: oids.certBag })[oids.certBag] ?? []
    )
      .flatMap(({ cert }) =>
        cert ? [new X509Certificate(forge.pki.certificateToPem(cert))] : [],
      )
      .filter((cert) => cert.checkPrivateKey(privateKey));
    if (certificates.length !== 1) throw error;
    return certificates[0];
  }
  const socket = new TLSSocket(new Socket(), {
    secureContext: context,
    isServer: true,
  });
  try {
    return socket.getX509Certificate() ?? undefined;
  } finally {
    socket.destroy();
  }
}

export function readA1Certificate(file: Buffer, password: string) {
  let certificate: X509Certificate | undefined;
  let taxId: string | null;
  try {
    certificate = openCertificate(file, password);
    taxId = certificate ? readTaxId(certificate) : null;
  } catch {
    throw new BadRequestException(
      'Não foi possível abrir o certificado. Confira o arquivo e a senha.',
    );
  }
  if (!certificate || !taxId || certificate.ca) {
    throw new BadRequestException(
      'O arquivo deve conter um certificado A1 de pessoa jurídica com CNPJ.',
    );
  }
  const from = Date.parse(certificate.validFrom);
  const until = Date.parse(certificate.validTo);
  const now = Date.now();
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(until) ||
    from > now ||
    until <= now
  ) {
    throw new BadRequestException(
      'O certificado está fora do prazo de validade.',
    );
  }
  return { taxId, expiresAt: new Date(until).toISOString() };
}
