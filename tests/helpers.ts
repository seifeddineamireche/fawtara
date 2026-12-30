import { generateKeyPairSync, sign } from 'node:crypto';
import { GENESIS_PIH } from '../src/codes.js';
import type { InvoiceInput, Seller } from '../src/types.js';

// --- Minimal DER encoder, used to make a throwaway self-signed certificate for the tests. ---

function derLength(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  return Buffer.from([0x82, n >> 8, n & 0xff]);
}
const tlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
const seq = (...parts: Buffer[]) => tlv(0x30, Buffer.concat(parts));
const set = (...parts: Buffer[]) => tlv(0x31, Buffer.concat(parts));
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'));
const ia5 = (s: string) => tlv(0x16, Buffer.from(s, 'ascii'));
const utcTime = (d: Date) => tlv(0x17, Buffer.from(`${d.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`, 'ascii'));

function oid(dotted: string): Buffer {
  const parts = dotted.split('.').map(Number);
  const bytes = [40 * parts[0]! + parts[1]!];
  for (const part of parts.slice(2)) {
    const chunk = [part & 0x7f];
    for (let v = part >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

function integer(n: bigint): Buffer {
  let hex = n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  let body = Buffer.from(hex, 'hex');
  if (body[0]! & 0x80) body = Buffer.concat([Buffer.from([0]), body]);
  return tlv(0x02, body);
}

const ECDSA_WITH_SHA256 = '1.2.840.10045.4.3.2';
const OID_CN = '2.5.4.3';
const OID_DC = '0.9.2342.19200300.100.1.25';
const OID_UID = '0.9.2342.19200300.100.1.1';
const OID_TITLE = '2.5.4.12';
const OID_SUBJECT_ALT_NAME = '2.5.29.17';

export const TEST_SERIAL = 0x6f0000782cbd68a70b03df47ac00010000782cn;

export interface TestSigner {
  certificate: string;
  privateKey: string;
  certificateDer: Buffer;
  publicKeyDer: Buffer;
  certificateSignature: Buffer;
}

const unitDetails = (userId: string) => seq(set(seq(oid(OID_UID), utf8(userId))), set(seq(oid(OID_TITLE), utf8('1100'))));

/**
 * Self-signed secp256k1 certificate with a DC=local, DC=gov issuer, like the ZATCA test CA. With `userId`, it has the
 * extension in which ZATCA's certificates hold the VAT number.
 */
export function makeTestSigner(userId?: string): TestSigner {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' });
  const name = seq(
    set(seq(oid(OID_DC), ia5('local'))),
    set(seq(oid(OID_DC), ia5('gov'))),
    set(seq(oid(OID_CN), utf8('Fawtara Test CA'))),
  );
  const tbs = seq(
    tlv(0xa0, integer(2n)),
    integer(TEST_SERIAL),
    seq(oid(ECDSA_WITH_SHA256)),
    name,
    seq(utcTime(new Date('2026-01-01T00:00:00Z')), utcTime(new Date('2030-01-01T00:00:00Z'))),
    name,
    publicKeyDer,
    ...(userId === undefined ? [] : [tlv(0xa3, seq(seq(oid(OID_SUBJECT_ALT_NAME), tlv(0x04, seq(tlv(0xa4, unitDetails(userId)))))))]),
  );
  const certificateSignature = sign('sha256', tbs, privateKey);
  const certificateDer = seq(tbs, seq(oid(ECDSA_WITH_SHA256)), tlv(0x03, Buffer.concat([Buffer.from([0]), certificateSignature])));
  const b64 = certificateDer.toString('base64');
  return {
    certificate: `-----BEGIN CERTIFICATE-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`,
    privateKey: privateKey.export({ type: 'sec1', format: 'pem' }) as string,
    certificateDer,
    publicKeyDer,
    certificateSignature,
  };
}

// --- Sample invoices ---

export const NOW = new Date('2026-12-21T09:00:00Z');

export const seller: Seller = {
  name: 'مؤسسة فوترة التجريبية',
  vatNumber: '312345678600003',
  id: { scheme: 'CRN', value: '1010010000' },
  address: {
    street: 'طريق الملك فهد',
    buildingNumber: '2322',
    additionalNumber: '8228',
    district: 'العليا',
    city: 'الرياض',
    postalCode: '12211',
    region: 'الرياض',
    countryCode: 'SA',
  },
};

export function simplifiedInvoice(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    kind: 'simplified',
    number: 'SME-0001',
    uuid: '3cf5ee18-ee25-44ea-a444-2c37ba7f28be',
    issueDate: '2026-12-20',
    issueTime: '10:15:00',
    icv: 1,
    pih: GENESIS_PIH,
    seller,
    lines: [
      { name: 'حاسوب محمول', quantity: 1, unitPrice: '3500.00' },
      { name: 'فأرة لاسلكية', quantity: 3, unitPrice: '45.50' },
    ],
    ...overrides,
  };
}

export function standardInvoice(overrides: Partial<InvoiceInput> = {}): InvoiceInput {
  return simplifiedInvoice({
    kind: 'standard',
    number: 'STD-0001',
    supplyDate: '2026-12-20',
    paymentMeansCode: '42',
    buyer: {
      name: 'شركة المشتري المحدودة',
      vatNumber: '300000000200003',
      address: {
        street: 'شارع التحلية',
        buildingNumber: '1111',
        additionalNumber: '2222',
        district: 'الروضة',
        city: 'جدة',
        postalCode: '23435',
        region: 'مكة المكرمة',
        countryCode: 'SA',
      },
    },
    ...overrides,
  });
}

/**
 * Recomputes the invoice hash from signed XML text the way the ZATCA SDK does: drop the XML
 * declaration and the three excluded elements (keeping the whitespace around them), expand empty
 * elements, then SHA-256.
 */
export function hashInputFromXml(xml: string): string {
  let body = xml.replace(/^<\?xml[^>]*\?>\s*/, '');
  const cut = (start: string, end: string) => {
    const i = body.indexOf(start);
    if (i < 0) return;
    body = body.slice(0, i) + body.slice(body.indexOf(end, i) + end.length);
  };
  cut('<ext:UBLExtensions>', '</ext:UBLExtensions>');
  cut('<cac:Signature>', '</cac:Signature>');
  const qr = body.indexOf('<cbc:ID>QR</cbc:ID>');
  if (qr >= 0) {
    const start = body.lastIndexOf('<cac:AdditionalDocumentReference>', qr);
    const end = body.indexOf('</cac:AdditionalDocumentReference>', qr) + '</cac:AdditionalDocumentReference>'.length;
    body = body.slice(0, start) + body.slice(end);
  }
  return body.replace(/<([\w:]+)([^<>]*?)\/>/g, '<$1$2></$1>').trimEnd();
}

export function pick(xml: string, re: RegExp): string {
  const m = re.exec(xml);
  if (!m?.[1]) throw new Error(`Pattern not found: ${re}`);
  return m[1];
}

/**
 * Works out the amounts of an invoice again from its XML, with the rules of the EN 16931 and ZATCA schematrons
 * (floating point numbers included), and throws when one does not match.
 */
export function checkAmounts(xml: string): void {
  const blocks = (source: string, tag: string) => [...source.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1]!);
  const value = (source: string, tag: string): string | undefined => new RegExp(`<${tag}(?: [^>]*)?>([^<]*)<`).exec(source)?.[1];
  const halalas = (source: string, tag: string) => Math.round(Number(value(source, tag) ?? 0) * 100);
  const equal = (rule: string, actual: number, expected: number) => {
    if (actual !== expected) throw new Error(`${rule}: ${actual} is not ${expected}\n${xml}`);
  };
  const sum = (list: string[], charge: boolean) =>
    list.filter((a) => value(a, 'cbc:ChargeIndicator') === String(charge)).reduce((total, a) => total + halalas(a, 'cbc:Amount'), 0);
  const vatOf = (source: string, tag: string) => {
    const category = blocks(source, tag)[0]!;
    return `${value(category, 'cbc:ID')}|${value(category, 'cbc:Percent')}`;
  };

  const allLines = blocks(xml, 'cac:InvoiceLine');
  const isPrepayment = (line: string) => line.includes('<cac:DocumentReference>');
  const lines = allLines.filter((line) => !isPrepayment(line));
  const prepayments = allLines.filter(isPrepayment);
  const header = xml.slice(0, xml.indexOf('<cac:InvoiceLine>'));
  const documentLevel = blocks(header, 'cac:AllowanceCharge');
  const taxable = new Map<string, number>();
  const add = (key: string, amount: number) => taxable.set(key, (taxable.get(key) ?? 0) + amount);

  for (const line of lines) {
    const own = blocks(line, 'cac:AllowanceCharge');
    const net = halalas(line, 'cbc:LineExtensionAmount');
    const gross = Math.round(Number(value(line, 'cbc:InvoicedQuantity')) * halalas(line, 'cbc:PriceAmount'));
    equal('BR-KSA-EN16931-11', net, gross + sum(own, true) - sum(own, false));
    equal('BR-KSA-51', halalas(line, 'cbc:RoundingAmount'), net + halalas(blocks(line, 'cac:TaxTotal')[0]!, 'cbc:TaxAmount'));
    add(vatOf(line, 'cac:ClassifiedTaxCategory'), net);
  }
  for (const a of documentLevel) {
    add(vatOf(a, 'cac:TaxCategory'), (value(a, 'cbc:ChargeIndicator') === 'true' ? 1 : -1) * halalas(a, 'cbc:Amount'));
  }
  for (const a of [...documentLevel, ...lines.flatMap((line) => blocks(line, 'cac:AllowanceCharge'))]) {
    const [percent, base] = [value(a, 'cbc:MultiplierFactorNumeric'), value(a, 'cbc:BaseAmount')];
    equal('BR-KSA-EN16931-04/05', Number(percent === undefined), Number(base === undefined));
    if (percent === undefined || base === undefined) continue;
    equal('BR-KSA-EN16931-03', halalas(a, 'cbc:Amount'), Math.floor(((Number(base) * Number(percent)) / 100) * 100 + 0.5));
  }

  let prepaid = 0;
  for (const line of prepayments) {
    const [reference, taxTotal] = [blocks(line, 'cac:DocumentReference')[0]!, blocks(line, 'cac:TaxTotal')[0]!];
    for (const tag of ['cbc:ID', 'cbc:IssueDate', 'cbc:IssueTime']) equal(`BR-KSA-73 ${tag}`, Number(Boolean(value(reference, tag))), 1);
    equal('BR-KSA-74', Number(value(reference, 'cbc:DocumentTypeCode')), 386);
    const zero = [[line, 'cbc:LineExtensionAmount'], [line, 'cbc:PriceAmount'], [taxTotal, 'cbc:TaxAmount'], [taxTotal, 'cbc:RoundingAmount']] as const;
    for (const [source, tag] of zero) equal(`BR-KSA-82 ${tag}`, halalas(source, tag), 0);
    const subtotal = blocks(taxTotal, 'cac:TaxSubtotal')[0]!;
    const [net, tax] = [halalas(subtotal, 'cbc:TaxableAmount'), halalas(subtotal, 'cbc:TaxAmount')];
    equal('BR-KSA-79', tax, Math.floor((net * Math.round(Number(value(subtotal, 'cbc:Percent'))) + 50) / 100));
    equal('BR-CO-04', Number(vatOf(line, 'cac:ClassifiedTaxCategory') === vatOf(subtotal, 'cac:TaxCategory')), 1);
    prepaid += net + tax;
    const category = vatOf(line, 'cac:ClassifiedTaxCategory');
    if (![...taxable.keys()].some((key) => key.startsWith(category.slice(0, 2)))) add(category, 0);
  }

  const subtotals = blocks(header, 'cac:TaxSubtotal');
  equal('BR-CO-18', subtotals.length, taxable.size);
  for (const subtotal of subtotals) {
    const amount = halalas(subtotal, 'cbc:TaxableAmount');
    equal('BR-S-08', amount, taxable.get(vatOf(subtotal, 'cac:TaxCategory')) ?? NaN);
    const rate = Math.round(Number(value(subtotal, 'cbc:Percent')));
    equal('BR-CO-17', halalas(subtotal, 'cbc:TaxAmount'), Math.floor((amount * rate + 50) / 100));
  }

  const [inSar, withSubtotals] = blocks(header, 'cac:TaxTotal');
  equal('BR-KSA-EN16931-08/09', Number(inSar!.includes('<cac:TaxSubtotal>')) * 2 + Number(withSubtotals!.includes('<cac:TaxSubtotal>')), 1);
  const currencies = [...xml.matchAll(/ currencyID="([^"]*)"/g)].map((m) => m[1]!);
  const currency = value(xml, 'cbc:DocumentCurrencyCode')!;
  equal('BR-53', Number(inSar!.includes('currencyID="SAR"')), 1);
  equal('BR-KSA-CL-02', currencies.filter((c) => c !== currency).length, currency === 'SAR' ? 0 : 1);
  equal('BR-KSA-87', blocks(header, 'cac:TaxExchangeRate').length, currency === 'SAR' ? 0 : 1);

  const totals = blocks(header, 'cac:LegalMonetaryTotal')[0]!;
  const vat = subtotals.reduce((total, s) => total + halalas(s, 'cbc:TaxAmount'), 0);
  equal('BR-CO-14', halalas(withSubtotals!, 'cbc:TaxAmount'), vat);
  const [whole, decimals = ''] = (value(header, 'cbc:CalculationRate') ?? '1').split('.');
  const scale = 10n ** BigInt(decimals.length);
  equal('BT-111', halalas(inSar!, 'cbc:TaxAmount'), Number((BigInt(vat) * BigInt(whole! + decimals) * 2n + scale) / (scale * 2n)));
  equal('BR-CO-10', halalas(totals, 'cbc:LineExtensionAmount'), lines.reduce((total, l) => total + halalas(l, 'cbc:LineExtensionAmount'), 0));
  equal('BR-CO-11', halalas(totals, 'cbc:AllowanceTotalAmount'), sum(documentLevel, false));
  equal('BR-CO-12', halalas(totals, 'cbc:ChargeTotalAmount'), sum(documentLevel, true));
  equal('BR-CO-13', halalas(totals, 'cbc:TaxExclusiveAmount'), [...taxable.values()].reduce((total, x) => total + x, 0));
  equal('BR-CO-15', halalas(totals, 'cbc:TaxInclusiveAmount'), halalas(totals, 'cbc:TaxExclusiveAmount') + vat);
  equal('BR-KSA-80', halalas(totals, 'cbc:PrepaidAmount'), prepaid);
  equal('BR-CO-16', halalas(totals, 'cbc:PayableAmount'), halalas(totals, 'cbc:TaxInclusiveAmount') - prepaid);
}
