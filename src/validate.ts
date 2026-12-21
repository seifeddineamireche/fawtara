import {
  BUYER_ID_SCHEMES,
  EXEMPTION_REASONS,
  PAYMENT_MEANS_CODES,
  SELLER_ID_SCHEMES,
} from './codes.js';
import { divRoundHalfUp, formatScaled, MONEY_SCALE, QUANTITY_SCALE, RATE_SCALE, toScaled } from './decimal.js';
import type {
  Address,
  InvoiceInput,
  InvoiceTotals,
  ValidateOptions,
  ValidationIssue,
  ValidationResult,
  VatCategory,
} from './types.js';

export interface NormalizedLine {
  name: string;
  unitCode: string;
  quantity: bigint;
  unitPrice: bigint;
  category: VatCategory;
  rate: bigint;
  exemptionReasonCode?: string;
  exemptionReason?: string;
  net: bigint;
  vat: bigint;
  total: bigint;
}

export interface NormalizedBreakdown {
  category: VatCategory;
  rate: bigint;
  taxable: bigint;
  tax: bigint;
  exemptionReasonCode?: string;
  exemptionReason?: string;
}

export interface Analysis {
  issues: ValidationIssue[];
  lines: NormalizedLine[];
  breakdown: NormalizedBreakdown[];
  lineExtension: bigint;
  vat: bigint;
}

const VAT_NUMBER = /^3\d{13}3$/;
const ALPHANUMERIC = /^[A-Za-z0-9]+$/;
const FOUR_DIGITS = /^\d{4}$/;
const FIVE_DIGITS = /^\d{5}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const UNIT_CODE = /^[A-Z0-9]{1,3}$/;
// Characters that are not allowed in XML 1.0 documents.
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;
const HUNDRED_PERCENT = 100n * 10n ** BigInt(RATE_SCALE);
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DATE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Today's date in Saudi Arabia (UTC+3, no daylight saving time). */
function riyadhToday(now: Date): string {
  return new Date(now.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

class IssueCollector {
  readonly issues: ValidationIssue[] = [];

  add(code: string, field: string, message: string): void {
    this.issues.push({ code, field, message });
  }

  /** Checks that a text field is present (when required) and holds no characters XML cannot carry. */
  text(value: unknown, field: string, required: boolean, code: string, label: string): value is string {
    if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
      if (required) this.add(code, field, `${label} is required.`);
      return false;
    }
    if (typeof value !== 'string') {
      this.add('FAWTARA-TYPE', field, `${label} must be a string.`);
      return false;
    }
    if (INVALID_XML_CHARS.test(value)) {
      this.add('FAWTARA-XML-CHAR', field, `${label} contains characters that are not allowed in XML.`);
      return false;
    }
    return true;
  }
}

function checkSaudiAddress(c: IssueCollector, address: Address, path: string, party: 'seller' | 'buyer'): void {
  const seller = party === 'seller';
  const required = seller ? 'BR-KSA-09' : 'BR-KSA-63';
  c.text(address.street, `${path}.street`, true, required, 'Street name');
  c.text(address.additionalStreet, `${path}.additionalStreet`, false, required, 'Additional street name');
  if (c.text(address.buildingNumber, `${path}.buildingNumber`, true, required, 'Building number')) {
    if (!FOUR_DIGITS.test(address.buildingNumber)) {
      c.add(seller ? 'BR-KSA-37' : 'FAWTARA-BUYER-BUILDING', `${path}.buildingNumber`, 'Building number must be 4 digits.');
    }
  }
  if (c.text(address.additionalNumber, `${path}.additionalNumber`, true, required, 'Additional number')) {
    if (!FOUR_DIGITS.test(address.additionalNumber)) {
      c.add(seller ? 'BR-KSA-64' : 'FAWTARA-BUYER-ADDITIONAL', `${path}.additionalNumber`, 'Additional number must be 4 digits.');
    }
  }
  c.text(address.district, `${path}.district`, true, required, 'District');
  c.text(address.city, `${path}.city`, true, required, 'City');
  if (c.text(address.postalCode, `${path}.postalCode`, true, required, 'Postal code')) {
    if (!FIVE_DIGITS.test(address.postalCode)) {
      c.add(seller ? 'BR-KSA-66' : 'BR-KSA-67', `${path}.postalCode`, 'Postal code must be 5 digits.');
    }
  }
  c.text(address.region, `${path}.region`, false, required, 'Region');
}

function checkSeller(c: IssueCollector, input: InvoiceInput): void {
  const seller = input.seller;
  if (!seller || typeof seller !== 'object') {
    c.add('FAWTARA-SELLER', 'seller', 'Seller is required.');
    return;
  }
  c.text(seller.name, 'seller.name', true, 'BR-06', 'Seller name');
  if (typeof seller.name === 'string' && Buffer.byteLength(seller.name, 'utf8') > 255) {
    c.add('FAWTARA-QR-LENGTH', 'seller.name', 'Seller name must be at most 255 UTF-8 bytes to fit in the QR code.');
  }
  if (c.text(seller.vatNumber, 'seller.vatNumber', true, 'BR-KSA-39', 'Seller VAT number')) {
    if (!VAT_NUMBER.test(seller.vatNumber)) {
      c.add('BR-KSA-40', 'seller.vatNumber', 'Seller VAT number must be 15 digits that start and end with 3.');
    }
  }
  if (!seller.id || typeof seller.id !== 'object') {
    c.add('BR-KSA-08', 'seller.id', 'Seller identification (for example the CRN) is required.');
  } else {
    if (!SELLER_ID_SCHEMES.includes(seller.id.scheme)) {
      c.add('BR-KSA-08', 'seller.id.scheme', `Seller identification scheme must be one of ${SELLER_ID_SCHEMES.join(', ')}.`);
    }
    if (c.text(seller.id.value, 'seller.id.value', true, 'BR-KSA-08', 'Seller identification') && !ALPHANUMERIC.test(seller.id.value)) {
      c.add('BR-KSA-08', 'seller.id.value', 'Seller identification must contain only letters and digits.');
    }
  }
  if (!seller.address || typeof seller.address !== 'object') {
    c.add('BR-KSA-09', 'seller.address', 'Seller address is required.');
    return;
  }
  if (seller.address.countryCode !== 'SA') {
    c.add('BR-KSA-38', 'seller.address.countryCode', 'Seller country code must be "SA".');
  }
  checkSaudiAddress(c, seller.address, 'seller.address', 'seller');
}

function checkBuyer(c: IssueCollector, input: InvoiceInput): void {
  const standard = input.kind === 'standard';
  const buyer = input.buyer;
  if (!buyer) {
    if (standard) c.add('BR-07', 'buyer', 'Buyer is required for standard tax invoices.');
    return;
  }
  c.text(buyer.name, 'buyer.name', standard, 'BR-07', 'Buyer name');
  if (buyer.vatNumber !== undefined && c.text(buyer.vatNumber, 'buyer.vatNumber', false, 'BR-KSA-44', 'Buyer VAT number')) {
    if (!VAT_NUMBER.test(buyer.vatNumber)) {
      c.add('BR-KSA-44', 'buyer.vatNumber', 'Buyer VAT number must be 15 digits that start and end with 3.');
    }
  }
  if (buyer.id !== undefined) {
    if (!buyer.id || !BUYER_ID_SCHEMES.includes(buyer.id.scheme)) {
      c.add('BR-KSA-14', 'buyer.id.scheme', `Buyer identification scheme must be one of ${BUYER_ID_SCHEMES.join(', ')}.`);
    }
    if (buyer.id && c.text(buyer.id.value, 'buyer.id.value', true, 'BR-KSA-14', 'Buyer identification') && !ALPHANUMERIC.test(buyer.id.value)) {
      c.add('BR-KSA-14', 'buyer.id.value', 'Buyer identification must contain only letters and digits.');
    }
  }
  if (standard && !buyer.vatNumber && !buyer.id) {
    c.add('FAWTARA-BUYER-ID', 'buyer', 'Standard tax invoices need the buyer VAT number or another buyer identification.');
  }
  const address = buyer.address;
  if (!address) {
    if (standard) c.add('BR-10', 'buyer.address', 'Buyer address is required for standard tax invoices.');
    return;
  }
  if (c.text(address.countryCode, 'buyer.address.countryCode', true, 'BR-10', 'Buyer country code') && !/^[A-Z]{2}$/.test(address.countryCode)) {
    c.add('FAWTARA-COUNTRY', 'buyer.address.countryCode', 'Buyer country code must be an ISO 3166-1 alpha-2 code.');
  }
  if (address.countryCode === 'SA') {
    checkSaudiAddress(c, address, 'buyer.address', 'buyer');
  } else {
    c.text(address.street, 'buyer.address.street', standard, 'BR-KSA-10', 'Buyer street name');
    c.text(address.city, 'buyer.address.city', standard, 'BR-KSA-10', 'Buyer city');
    c.text(address.postalCode, 'buyer.address.postalCode', standard, 'BR-KSA-10', 'Buyer postal code');
    for (const key of ['additionalStreet', 'buildingNumber', 'additionalNumber', 'district', 'region'] as const) {
      c.text(address[key], `buyer.address.${key}`, false, 'BR-KSA-10', key);
    }
  }
}

function checkHeader(c: IssueCollector, input: InvoiceInput, options: ValidateOptions): void {
  if (input.kind !== 'standard' && input.kind !== 'simplified') {
    c.add('BR-KSA-06', 'kind', 'Invoice kind must be "standard" or "simplified".');
  }
  const type = input.type ?? 'invoice';
  if (!['invoice', 'credit-note', 'debit-note'].includes(type)) {
    c.add('BR-KSA-05', 'type', 'Document type must be "invoice", "credit-note" or "debit-note".');
  }
  c.text(input.number, 'number', true, 'BR-02', 'Invoice number');
  if (input.uuid !== undefined && (typeof input.uuid !== 'string' || !UUID.test(input.uuid))) {
    c.add('BR-KSA-03', 'uuid', 'UUID must be a 36 character UUID.');
  }
  if (!isValidDate(input.issueDate)) {
    c.add('BR-KSA-F-01', 'issueDate', 'Issue date must be a valid date formatted YYYY-MM-DD.');
  } else if (input.issueDate > riyadhToday(options.now ?? new Date())) {
    c.add('BR-KSA-04', 'issueDate', 'Issue date must not be in the future.');
  }
  if (typeof input.issueTime !== 'string' || !TIME.test(input.issueTime)) {
    c.add('BR-KSA-70', 'issueTime', 'Issue time must be formatted HH:MM:SS.');
  }
  if (!Number.isSafeInteger(input.icv) || input.icv < 0) {
    c.add('BR-KSA-34', 'icv', 'Invoice counter value must be a non-negative integer.');
  }
  if (typeof input.pih !== 'string' || input.pih.length === 0 || !BASE64.test(input.pih)) {
    c.add('BR-KSA-61', 'pih', 'Previous invoice hash must be a base64 string. Use GENESIS_PIH for the first invoice.');
  }
  if (input.currency !== undefined && input.currency !== 'SAR') {
    c.add('FAWTARA-CURRENCY', 'currency', 'Only SAR invoices are supported in this version.');
  }
  c.text(input.note, 'note', false, 'BR-KSA-F-01', 'Note');

  if (input.supplyDate !== undefined && !isValidDate(input.supplyDate)) {
    c.add('BR-KSA-F-01', 'supplyDate', 'Supply date must be a valid date formatted YYYY-MM-DD.');
  }
  if (input.supplyEndDate !== undefined) {
    if (!isValidDate(input.supplyEndDate)) {
      c.add('BR-KSA-F-01', 'supplyEndDate', 'Supply end date must be a valid date formatted YYYY-MM-DD.');
    } else if (input.supplyDate === undefined) {
      c.add('BR-KSA-35', 'supplyDate', 'A supply date is required when a supply end date is given.');
    } else if (isValidDate(input.supplyDate) && input.supplyEndDate < input.supplyDate) {
      c.add('BR-KSA-36', 'supplyEndDate', 'Supply end date must not be before the supply date.');
    }
  }
  if (input.kind === 'standard' && type === 'invoice' && input.supplyDate === undefined) {
    c.add('BR-KSA-15', 'supplyDate', 'Standard tax invoices must contain the supply date.');
  }
  if (input.paymentMeansCode !== undefined && !PAYMENT_MEANS_CODES.includes(input.paymentMeansCode)) {
    c.add('BR-KSA-16', 'paymentMeansCode', `Payment means code must be one of ${PAYMENT_MEANS_CODES.join(', ')}.`);
  }
  if (input.kind === 'standard' && input.paymentMeansCode === undefined) {
    c.add('BR-KSA-16', 'paymentMeansCode', 'Standard invoices must contain a payment means code.');
  }
  if (type === 'credit-note' || type === 'debit-note') {
    c.text(input.billingReference, 'billingReference', true, 'BR-KSA-56', 'Billing reference (original invoice number)');
    c.text(input.noteReason, 'noteReason', true, 'BR-KSA-17', 'Reason for the credit or debit note');
  } else {
    c.text(input.billingReference, 'billingReference', false, 'BR-KSA-56', 'Billing reference');
    c.text(input.noteReason, 'noteReason', false, 'BR-KSA-17', 'Note reason');
  }
}

function analyzeLines(c: IssueCollector, input: InvoiceInput): NormalizedLine[] {
  const lines: NormalizedLine[] = [];
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    c.add('BR-16', 'lines', 'An invoice must have at least one line.');
    return lines;
  }
  input.lines.forEach((line, i) => {
    const path = `lines[${i}]`;
    c.text(line.name, `${path}.name`, true, 'BR-25', 'Item name');
    const unitCode = line.unitCode ?? 'PCE';
    if (typeof unitCode !== 'string' || !UNIT_CODE.test(unitCode)) {
      c.add('FAWTARA-UNIT', `${path}.unitCode`, 'Unit code must be a UN/ECE recommendation 20 code such as PCE.');
    }
    const quantity = toScaled(line.quantity, QUANTITY_SCALE);
    if (quantity === null || quantity === 0n) {
      c.add('BR-KSA-F-04', `${path}.quantity`, 'Quantity must be a positive number with at most 6 decimals.');
    }
    const unitPrice = toScaled(line.unitPrice, MONEY_SCALE);
    if (unitPrice === null) {
      c.add('BR-KSA-DEC-05', `${path}.unitPrice`, 'Unit price must be a non-negative number with at most 2 decimals.');
    }
    const category = line.vatCategory ?? 'S';
    if (!['S', 'Z', 'E', 'O'].includes(category)) {
      c.add('BR-CL-18', `${path}.vatCategory`, 'VAT category must be S, Z, E or O.');
    }
    const rate = toScaled(line.vatRate ?? (category === 'S' ? 15 : 0), RATE_SCALE);
    if (rate === null || rate > HUNDRED_PERCENT) {
      c.add('BR-KSA-DEC-02', `${path}.vatRate`, 'VAT rate must be between 0 and 100 with at most 2 decimals.');
    } else if (category === 'S' && rate === 0n) {
      c.add('BR-S-05', `${path}.vatRate`, 'Category S needs a VAT rate above zero.');
    } else if (category !== 'S' && rate !== 0n) {
      c.add(`BR-${category}-05`, `${path}.vatRate`, `Category ${category} must have a VAT rate of 0.`);
    }

    let exemptionReasonCode: string | undefined;
    let exemptionReason: string | undefined;
    if (category === 'S') {
      if (line.exemptionReasonCode !== undefined || line.exemptionReason !== undefined) {
        c.add('BR-S-10', path, 'Category S lines must not have an exemption reason.');
      }
    } else {
      const code = line.exemptionReasonCode;
      const known = code ? EXEMPTION_REASONS[code] : undefined;
      if (!code) {
        c.add('BR-KSA-69', `${path}.exemptionReasonCode`, `Category ${category} lines need an exemption reason code.`);
      } else if (!known || known.category !== category) {
        c.add('BR-KSA-CL-04', `${path}.exemptionReasonCode`, `"${code}" is not a ZATCA exemption reason code for category ${category}.`);
      } else {
        exemptionReasonCode = code;
        if (known.text) {
          if (line.exemptionReason !== undefined && line.exemptionReason.trim() !== known.text) {
            c.add('BR-KSA-CL-05', `${path}.exemptionReason`, `The reason text for ${code} must be "${known.text}". Leave it empty to use it.`);
          }
          exemptionReason = known.text;
        } else if (c.text(line.exemptionReason, `${path}.exemptionReason`, true, 'BR-KSA-69', 'Exemption reason text')) {
          exemptionReason = line.exemptionReason.trim();
        }
      }
    }

    if (quantity !== null && unitPrice !== null && rate !== null) {
      const product = quantity * unitPrice;
      const factor = 10n ** BigInt(QUANTITY_SCALE);
      if (product % factor !== 0n) {
        c.add('BR-KSA-EN16931-11', path, 'Quantity × unit price must give an amount with at most 2 decimals.');
      }
      const net = product / factor;
      const vat = divRoundHalfUp(net * rate, HUNDRED_PERCENT);
      lines.push({
        name: line.name,
        unitCode,
        quantity,
        unitPrice,
        category,
        rate,
        exemptionReasonCode,
        exemptionReason,
        net,
        vat,
        total: net + vat,
      });
    }
  });
  return lines;
}

function buildBreakdown(c: IssueCollector, input: InvoiceInput, lines: NormalizedLine[]): NormalizedBreakdown[] {
  const groups = new Map<string, NormalizedBreakdown>();
  for (const line of lines) {
    const key = `${line.category}|${line.rate}`;
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        category: line.category,
        rate: line.rate,
        taxable: line.net,
        tax: 0n,
        exemptionReasonCode: line.exemptionReasonCode,
        exemptionReason: line.exemptionReason,
      });
    } else {
      group.taxable += line.net;
      if (group.exemptionReasonCode !== line.exemptionReasonCode) {
        c.add('FAWTARA-CATEGORY', 'lines', `All category ${line.category} lines of one invoice must use the same exemption reason code.`);
      }
    }
  }
  const categories = new Set(lines.map((l) => l.category));
  if (categories.has('O') && categories.size > 1) {
    c.add('BR-O-11', 'lines', 'An invoice with out of scope (O) lines cannot contain other VAT categories.');
  }
  const breakdown = [...groups.values()];
  for (const group of breakdown) group.tax = divRoundHalfUp(group.taxable * group.rate, HUNDRED_PERCENT);

  const reasons = new Set(breakdown.map((b) => b.exemptionReasonCode).filter(Boolean));
  if (reasons.has('VATEX-SA-EDU') || reasons.has('VATEX-SA-HEA')) {
    if (input.buyer?.id?.scheme !== 'NAT') {
      c.add('BR-KSA-49', 'buyer.id', 'Private education or healthcare to citizens needs the buyer national ID (scheme NAT).');
    }
    if (input.kind === 'simplified' && !input.buyer?.name) {
      c.add('BR-KSA-25', 'buyer.name', 'Private education or healthcare to citizens needs the buyer name.');
    }
  }
  return breakdown;
}

export function analyzeInvoice(input: InvoiceInput, options: ValidateOptions = {}): Analysis {
  const c = new IssueCollector();
  if (!input || typeof input !== 'object') {
    c.add('FAWTARA-INPUT', '', 'Invoice input must be an object.');
    return { issues: c.issues, lines: [], breakdown: [], lineExtension: 0n, vat: 0n };
  }
  checkHeader(c, input, options);
  checkSeller(c, input);
  checkBuyer(c, input);
  const lines = analyzeLines(c, input);
  const breakdown = buildBreakdown(c, input, lines);
  const lineExtension = lines.reduce((sum, l) => sum + l.net, 0n);
  const vat = breakdown.reduce((sum, b) => sum + b.tax, 0n);
  return { issues: c.issues, lines, breakdown, lineExtension, vat };
}

/** Checks an invoice against the ZATCA rules this library knows about, without building it. */
export function validateInvoice(input: InvoiceInput, options: ValidateOptions = {}): ValidationResult {
  const { issues } = analyzeInvoice(input, options);
  return { valid: issues.length === 0, issues };
}

export function totalsFromAnalysis(a: Analysis): InvoiceTotals {
  const money = (v: bigint) => formatScaled(v, MONEY_SCALE);
  const taxInclusive = a.lineExtension + a.vat;
  return {
    lineExtension: money(a.lineExtension),
    taxExclusive: money(a.lineExtension),
    vat: money(a.vat),
    taxInclusive: money(taxInclusive),
    payable: money(taxInclusive),
    lines: a.lines.map((l) => ({ net: money(l.net), vat: money(l.vat), total: money(l.total) })),
    breakdown: a.breakdown.map((b) => ({
      category: b.category,
      rate: formatScaled(b.rate, RATE_SCALE),
      taxableAmount: money(b.taxable),
      taxAmount: money(b.tax),
      ...(b.exemptionReasonCode ? { exemptionReasonCode: b.exemptionReasonCode } : {}),
      ...(b.exemptionReason ? { exemptionReason: b.exemptionReason } : {}),
    })),
  };
}

export class InvoiceValidationError extends Error {
  readonly issues: ValidationIssue[];

  constructor(issues: ValidationIssue[]) {
    super(`Invoice is not valid: ${issues.map((i) => `[${i.code}] ${i.field}: ${i.message}`).join('; ')}`);
    this.name = 'InvoiceValidationError';
    this.issues = issues;
  }
}

/** Computes line, VAT breakdown and document totals. Throws InvoiceValidationError when the invoice is not valid. */
export function computeTotals(input: InvoiceInput, options: ValidateOptions = {}): InvoiceTotals {
  const analysis = analyzeInvoice(input, options);
  if (analysis.issues.length > 0) throw new InvoiceValidationError(analysis.issues);
  return totalsFromAnalysis(analysis);
}
