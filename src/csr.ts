import { createPublicKey, sign } from 'node:crypto';
import { loadPrivateKey, USER_ID_OID } from './certificate.js';
import { context, integer, octetString, oid, printableString, sequence, set, bitString, utf8String } from './der.js';
import type { ValidationIssue } from './types.js';
import { looksMistyped, MISTYPED_TIN, MISTYPED_VAT_NUMBER, VAT_NUMBER_WARNING } from './vat-number.js';

/** ZATCA environment: `sandbox` is the developer portal, `simulation` the pre-production portal. */
export type ZatcaEnvironment = 'sandbox' | 'simulation' | 'production';

export interface CsrInput {
  /** EC secp256k1 private key of the e-invoicing unit: PEM (SEC1 or PKCS#8) or base64 DER. Keep it: it signs the invoices. */
  privateKey: string;
  /** The ZATCA environment the certificate is for. It sets the certificate template name. */
  environment: ZatcaEnvironment;
  /** Unique name or asset tracking number of the e-invoicing unit (CN). */
  commonName: string;
  /** Unit serial number (SN), in the form "1-<solution provider>|2-<model or version>|3-<serial number>". */
  serialNumber: string;
  /** Taxpayer VAT number (UID): 15 digits, starting and ending with 3. */
  vatNumber: string;
  /** Taxpayer name (O), as on the VAT registration certificate. */
  organizationName: string;
  /** Branch name (OU). For a VAT group (11th digit of the VAT number is 1): the 10-digit TIN of the group member. */
  organizationUnit: string;
  /** Invoice types the unit issues (title). Default `both`. */
  invoiceTypes?: 'standard' | 'simplified' | 'both';
  /** Branch address (registeredAddress). */
  address: string;
  /** Business category or industry of the taxpayer (businessCategory). */
  industry: string;
  /** ISO 3166 country code (C). Default `SA`. */
  countryCode?: string;
}

export interface Csr {
  /** PEM certificate signing request. */
  pem: string;
  /** DER certificate signing request. */
  der: Buffer;
  /** Base64 of the PEM text: the `csr` value the ZATCA compliance and renewal APIs expect. */
  base64: string;
  /** Tax numbers that look mistyped (FAWTARA-VAT-NUMBER). The certificate would be for that number. */
  warnings: ValidationIssue[];
}

export class CsrValidationError extends Error {
  readonly issues: ValidationIssue[];

  constructor(issues: ValidationIssue[]) {
    super(`CSR input is not valid: ${issues.map((i) => `${i.field}: ${i.message}`).join('; ')}`);
    this.name = 'CsrValidationError';
    this.issues = issues;
  }
}

/** Certificate template name per environment (Microsoft certificate template extension, OID 1.3.6.1.4.1.311.20.2). */
export const CERTIFICATE_TEMPLATES: Readonly<Record<ZatcaEnvironment, string>> = {
  sandbox: 'TSTZATCA-Code-Signing',
  simulation: 'PREZATCA-Code-Signing',
  production: 'ZATCA-Code-Signing',
};

const INVOICE_TYPE_CODES = { standard: '1000', simplified: '0100', both: '1100' } as const;

const OID = {
  country: '2.5.4.6',
  organizationUnit: '2.5.4.11',
  organization: '2.5.4.10',
  commonName: '2.5.4.3',
  surname: '2.5.4.4',
  userId: USER_ID_OID,
  title: '2.5.4.12',
  registeredAddress: '2.5.4.26',
  businessCategory: '2.5.4.15',
  extensionRequest: '1.2.840.113549.1.9.14',
  subjectAltName: '2.5.29.17',
  certificateTemplateName: '1.3.6.1.4.1.311.20.2',
  ecdsaWithSha256: '1.2.840.10045.4.3.2',
} as const;

/** Longest value, in UTF-8 bytes, accepted for each name attribute. */
const MAX_VALUE_BYTES = 64;

/** Says whether a VAT number is the one of a VAT group: its 11th digit is 1. */
const isVatGroup = (vatNumber: string | undefined) => /^3\d{9}1\d{3}3$/.test(vatNumber ?? '');

function validateCsrInput(input: CsrInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (field: string, message: string) => issues.push({ code: 'FAWTARA-CSR', field, message });

  if (!(input.environment in CERTIFICATE_TEMPLATES)) add('environment', 'Environment must be sandbox, simulation or production.');
  if (!/^3\d{13}3$/.test(input.vatNumber ?? '')) add('vatNumber', 'VAT number must be 15 digits, starting and ending with 3.');
  if (!/^1-[^|]+\|2-[^|]+\|3-[^|]+$/.test(input.serialNumber ?? '')) {
    add('serialNumber', 'Serial number must look like "1-<solution provider>|2-<model or version>|3-<serial number>".');
  }
  if (input.invoiceTypes !== undefined && !(input.invoiceTypes in INVOICE_TYPE_CODES)) {
    add('invoiceTypes', 'Invoice types must be standard, simplified or both.');
  }
  if (!/^[A-Z]{2}$/.test(input.countryCode ?? 'SA')) add('countryCode', 'Country code must be 2 capital letters.');
  if (isVatGroup(input.vatNumber) && !/^\d{10}$/.test(input.organizationUnit ?? '')) {
    add('organizationUnit', 'For a VAT group (11th digit of the VAT number is 1), the organization unit must be the 10-digit TIN.');
  }
  const texts: Array<[keyof CsrInput, string | undefined]> = [
    ['commonName', input.commonName],
    ['serialNumber', input.serialNumber],
    ['organizationName', input.organizationName],
    ['organizationUnit', input.organizationUnit],
    ['address', input.address],
    ['industry', input.industry],
  ];
  for (const [field, value] of texts) {
    if (typeof value !== 'string' || value.trim() === '') add(field, 'Required.');
    else if (Buffer.byteLength(value, 'utf8') > MAX_VALUE_BYTES) add(field, `Must be at most ${MAX_VALUE_BYTES} bytes in UTF-8 (Arabic letters take 2 bytes).`);
  }
  return issues;
}

/** Finds the tax numbers that look mistyped, in input without issues. */
function findCsrWarnings(input: CsrInput): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];
  if (looksMistyped(input.vatNumber)) warnings.push({ code: VAT_NUMBER_WARNING, field: 'vatNumber', message: MISTYPED_VAT_NUMBER });
  if (isVatGroup(input.vatNumber) && looksMistyped(input.organizationUnit)) {
    warnings.push({ code: VAT_NUMBER_WARNING, field: 'organizationUnit', message: MISTYPED_TIN });
  }
  return warnings;
}

const attribute = (type: string, value: Buffer) => set(sequence(oid(type), value));

/**
 * Creates the certificate signing request (CSR) that ZATCA signs to issue the compliance and production
 * certificates (CSIDs) of an e-invoicing unit.
 */
export function createCsr(input: CsrInput): Csr {
  const issues = validateCsrInput(input);
  const key = issues.length === 0 ? loadPrivateKey(input.privateKey) : undefined;
  if (key && (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'secp256k1')) {
    issues.push({ code: 'FAWTARA-CSR', field: 'privateKey', message: 'Private key must be an EC secp256k1 key.' });
  }
  if (issues.length > 0 || !key) throw new CsrValidationError(issues);

  const subject = sequence(
    attribute(OID.country, printableString(input.countryCode ?? 'SA')),
    attribute(OID.organizationUnit, utf8String(input.organizationUnit)),
    attribute(OID.organization, utf8String(input.organizationName)),
    attribute(OID.commonName, utf8String(input.commonName)),
  );
  const unitDetails = sequence(
    attribute(OID.surname, utf8String(input.serialNumber)),
    attribute(OID.userId, utf8String(input.vatNumber)),
    attribute(OID.title, utf8String(INVOICE_TYPE_CODES[input.invoiceTypes ?? 'both'])),
    attribute(OID.registeredAddress, utf8String(input.address)),
    attribute(OID.businessCategory, utf8String(input.industry)),
  );
  const extensions = sequence(
    sequence(oid(OID.certificateTemplateName), octetString(printableString(CERTIFICATE_TEMPLATES[input.environment]))),
    // GeneralNames with one directoryName ([4], explicit because Name is a CHOICE).
    sequence(oid(OID.subjectAltName), octetString(sequence(context(4, unitDetails)))),
  );
  const info = sequence(
    integer(0),
    subject,
    createPublicKey(key).export({ type: 'spki', format: 'der' }),
    context(0, sequence(oid(OID.extensionRequest), set(extensions))),
  );
  const der = sequence(info, sequence(oid(OID.ecdsaWithSha256)), bitString(sign('sha256', info, key)));
  const pem = `-----BEGIN CERTIFICATE REQUEST-----\n${der.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE REQUEST-----\n`;
  return { pem, der, base64: Buffer.from(pem, 'utf8').toString('base64'), warnings: findCsrWarnings(input) };
}
