import { createHash, createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto';
import { oid } from './der.js';

export interface CertificateInfo {
  /** Base64 of the DER certificate, as written to ds:X509Certificate. */
  base64: string;
  /** Issuer distinguished name, most specific part first, for example "CN=TSZEINVOICE-SubCA-1, DC=extgazt, DC=gov, DC=local". */
  issuerName: string;
  /** Serial number in decimal. */
  serialNumber: string;
  /** DER SubjectPublicKeyInfo of the certificate key (QR tag 8). */
  publicKey: Buffer;
  /** DER signature of the certificate by its issuer (QR tag 9). */
  signature: Buffer;
  /** Certificate digest used in the XAdES properties: base64 of the hex SHA-256 of `base64`. */
  digest: string;
  /** VAT number of the taxpayer that ZATCA issued the certificate for. Undefined when the certificate has none. */
  vatNumber?: string;
  x509: X509Certificate;
}

/** The name attribute that holds the VAT number of the taxpayer (UID), in the CSR and in the certificate. */
export const USER_ID_OID = '0.9.2342.19200300.100.1.1';
const USER_ID = oid(USER_ID_OID);

const BASE64_ONLY = /^[A-Za-z0-9+/=]+$/;

/** Accepts a PEM certificate, a base64 DER certificate, or the base64 `binarySecurityToken` returned by the ZATCA API. */
export function normalizeCertificate(input: string): string {
  const pem = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(input);
  const compact = (pem ? pem[1]! : input).replace(/\s+/g, '');
  if (!BASE64_ONLY.test(compact)) throw new TypeError('Certificate must be PEM or base64.');
  const der = Buffer.from(compact, 'base64');
  if (der[0] === 0x30) return compact;
  // The ZATCA API returns the base64 certificate encoded once more as base64.
  const inner = der.toString('latin1').replace(/\s+/g, '');
  if (BASE64_ONLY.test(inner) && Buffer.from(inner, 'base64')[0] === 0x30) return inner;
  throw new TypeError('Certificate is not a DER X.509 certificate.');
}

function readLength(buf: Buffer, offset: number): [length: number, valueStart: number] {
  const first = buf[offset];
  if (first === undefined) throw new RangeError('Truncated DER data.');
  if (first < 0x80) return [first, offset + 1];
  const count = first & 0x7f;
  let length = 0;
  for (let k = 0; k < count; k++) length = length * 256 + (buf[offset + 1 + k] ?? 0);
  return [length, offset + 1 + count];
}

/** Returns the signatureValue BIT STRING content of a DER certificate. */
function certificateSignature(der: Buffer): Buffer {
  // Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signatureValue BIT STRING }
  let [, pos] = readLength(der, 1);
  for (let field = 0; field < 2; field++) {
    const [len, start] = readLength(der, pos + 1);
    pos = start + len;
  }
  if (der[pos] !== 0x03) throw new TypeError('Certificate signature is not a BIT STRING.');
  const [len, start] = readLength(der, pos + 1);
  return der.subarray(start + 1, start + len);
}

/** Returns the VAT number in a DER certificate. ZATCA keeps it where the CSR has it, in the subject alternative name. */
function certificateVatNumber(der: Buffer): string | undefined {
  const at = der.indexOf(USER_ID);
  if (at < 0) return undefined;
  // AttributeTypeAndValue ::= SEQUENCE { type OBJECT IDENTIFIER, value (a string of any type) }
  const [length, start] = readLength(der, at + USER_ID.length + 1);
  const value = der.toString('utf8', start, start + length).trim();
  return /^\d{15}$/.test(value) ? value : undefined;
}

export function parseCertificate(input: string): CertificateInfo {
  const base64 = normalizeCertificate(input);
  const pem = `-----BEGIN CERTIFICATE-----\n${base64.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`;
  const x509 = new X509Certificate(pem);
  const der = Buffer.from(base64, 'base64');
  const vatNumber = certificateVatNumber(der);
  const hexDigest = createHash('sha256').update(base64, 'utf8').digest('hex');
  return {
    base64,
    issuerName: x509.issuer.split('\n').reverse().join(', '),
    serialNumber: BigInt(`0x${x509.serialNumber}`).toString(10),
    publicKey: x509.publicKey.export({ type: 'spki', format: 'der' }),
    signature: certificateSignature(der),
    digest: Buffer.from(hexDigest, 'utf8').toString('base64'),
    ...(vatNumber !== undefined && { vatNumber }),
    x509,
  };
}

/** Accepts a PEM private key (SEC1 or PKCS#8) or base64 DER, as found in the ZATCA SDK. */
export function loadPrivateKey(input: string): KeyObject {
  if (input.includes('-----BEGIN')) return createPrivateKey(input);
  const der = Buffer.from(input.replace(/\s+/g, ''), 'base64');
  try {
    return createPrivateKey({ key: der, format: 'der', type: 'sec1' });
  } catch {
    return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  }
}
