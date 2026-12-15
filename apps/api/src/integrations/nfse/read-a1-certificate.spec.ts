import forge from 'node-forge';
import { readA1Certificate } from './read-a1-certificate';

describe('A1 de empresa operadora', () => {
  const taxId = '12345678000199';
  const password = 'senha-sintetica';
  let keys: forge.pki.rsa.KeyPair;

  beforeAll(() => {
    keys = forge.pki.rsa.generateKeyPair({ bits: 2048 });
  });

  function fixture(identityOid = '2.16.76.1.3.3', expired = false) {
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date(Date.now() - 86400000);
    cert.validity.notAfter = new Date(
      Date.now() + (expired ? -1000 : 86400000),
    );
    const subject = [
      { name: 'commonName', value: 'Empresa sintética de teste' },
    ];
    cert.setSubject(subject);
    cert.setIssuer(subject);
    const { create, Class, Type, oidToDer, toDer } = forge.asn1;
    const otherName = create(Class.CONTEXT_SPECIFIC, 0, true, [
      create(
        Class.UNIVERSAL,
        Type.OID,
        false,
        oidToDer(identityOid).getBytes(),
      ),
      create(Class.CONTEXT_SPECIFIC, 0, true, [
        create(Class.UNIVERSAL, Type.OCTETSTRING, false, taxId),
      ]),
    ]);
    cert.setExtensions([
      { name: 'basicConstraints', cA: false },
      {
        id: '2.5.29.17',
        value: toDer(
          create(Class.UNIVERSAL, Type.SEQUENCE, true, [otherName]),
        ).getBytes(),
      },
    ]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    const pfx = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, {
      algorithm: 'aes256',
    });
    return Buffer.from(toDer(pfx).getBytes(), 'binary');
  }

  it('lê o CNPJ pelo OID do certificado e valida a senha', () => {
    const file = fixture();
    expect(readA1Certificate(file, password).taxId).toBe(taxId);
    expect(() => readA1Certificate(file, 'senha-incorreta')).toThrow(/senha/i);
  });

  it('rejeita certificado vencido ou que tenha o número somente em outro OID', () => {
    expect(() => readA1Certificate(fixture('2.16.76.1.3.2'), password)).toThrow(
      /CNPJ/,
    );
    expect(() =>
      readA1Certificate(fixture('2.16.76.1.3.3', true), password),
    ).toThrow(/validade/);
  });

  it('rejeita arquivo que não é PKCS#12', () => {
    expect(() =>
      readA1Certificate(Buffer.from('arquivo sintético'), password),
    ).toThrow(/arquivo/);
  });

  it('valida o MAC e a chave no leitor alternativo de PKCS#12', () => {
    const nativeReader = jest
      .spyOn(
        jest.requireActual<typeof import('node:tls')>('node:tls'),
        'createSecureContext',
      )
      .mockImplementation(() => {
        throw new Error('Unsupported PKCS12 PFX data');
      });
    try {
      const file = fixture();
      expect(readA1Certificate(file, password).taxId).toBe(taxId);
      expect(() => readA1Certificate(file, 'senha-incorreta')).toThrow(/senha/);
    } finally {
      nativeReader.mockRestore();
    }
  });
});
