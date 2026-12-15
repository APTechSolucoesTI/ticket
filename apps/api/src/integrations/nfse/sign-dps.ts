import { createPrivateKey, X509Certificate } from 'node:crypto';
import forge from 'node-forge';
import { SignedXml } from 'xml-crypto';

const namespace = 'http://www.sped.fazenda.gov.br/nfse';
const signatureNamespace = 'http://www.w3.org/2000/09/xmldsig#';
const canonicalization = signatureNamespace + 'enveloped-signature';
const c14n = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';

export function openDpsSigningCredentials(file: Buffer, password: string) {
  const pfx = forge.pkcs12.pkcs12FromAsn1(
    forge.asn1.fromDer(file.toString('binary')),
    true,
    password,
  );
  const oids = forge.pki.oids;
  const keys = [oids.keyBag, oids.pkcs8ShroudedKeyBag].flatMap(
    (bagType) => pfx.getBags({ bagType })[bagType] ?? [],
  );
  const [entry] = keys;
  if (keys.length !== 1 || !entry?.key)
    throw new Error('Chave A1 indisponível.');
  const key = forge.pki.privateKeyToPem(entry.key);
  const privateKey = createPrivateKey(key);
  const certificates = (
    pfx.getBags({ bagType: oids.certBag })[oids.certBag] ?? []
  ).flatMap(({ cert }) =>
    cert ? [new X509Certificate(forge.pki.certificateToPem(cert))] : [],
  );
  const matches = certificates.filter((cert) =>
    cert.checkPrivateKey(privateKey),
  );
  if (matches.length !== 1)
    throw new Error('Certificado A1 sem chave correspondente.');
  const [leaf] = matches;
  return {
    key,
    cert: leaf.toString(),
    chain: [leaf, ...certificates.filter((cert) => cert !== leaf)]
      .map((cert) => cert.toString())
      .join('\n'),
  };
}

export function signDps(
  xml: string,
  credentials: { key: string; cert: string },
) {
  const target =
    "/*[local-name()='DPS' and namespace-uri()='" +
    namespace +
    "']/*[local-name()='infDPS' and namespace-uri()='" +
    namespace +
    "']";
  const signature = new SignedXml({
    privateKey: credentials.key,
    publicCert: credentials.cert,
    getKeyInfoContent: SignedXml.getKeyInfoContent,
    canonicalizationAlgorithm: c14n,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  });
  signature.addReference({
    xpath: target,
    transforms: [canonicalization, c14n],
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
  });
  signature.computeSignature(xml, {
    location: { reference: target, action: 'after' },
  });
  return signature.getSignedXml();
}
