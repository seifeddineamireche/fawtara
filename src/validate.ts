import {
  BUYER_ID_SCHEMES,
  CHARGE_REASONS,
  CURRENCY_CODES,
  DISCOUNT_REASONS,
  DOCUMENT_TYPE_CODES,
  EXEMPTION_REASONS,
  PAYMENT_MEANS_CODES,
  SELLER_ID_SCHEMES,
  TRANSACTION_TYPES,
} from './codes.js';
import { divRoundHalfUp, EXCHANGE_RATE_SCALE, formatScaled, MONEY_SCALE, QUANTITY_SCALE, RATE_SCALE, toScaled } from './decimal.js';
import type {
  Address,
  ChargeInput,
  DiscountInput,
  InvoiceInput,
  InvoiceLineInput,
  InvoiceTotals,
  PrepaymentInput,
  ValidateOptions,
  ValidationIssue,
  ValidationResult,
  VatCategory,
  VatSelection,
} from './types.js';
import { findWarnings } from './warnings.js';

/** A discount or a charge with its amount worked out. */
export interface Adjustment {
  charge: boolean;
  amount: bigint;
  /** Left out when ZATCA's own formula would give another amount: see `zatcaPercentage`. */
  percentage?: { percent: bigint; base: bigint };
  reasonCode?: string;
  reason: string;
}

/** A discount or a charge on the whole invoice. */
export interface InvoiceAdjustment extends Adjustment {
  category: VatCategory;
  rate: bigint;
}

export interface NormalizedLine {
  name: string;
  unitCode: string;
  quantity: bigint;
  unitPrice: bigint;
  category: VatCategory;
  rate: bigint;
  exemptionReasonCode?: string;
  exemptionReason?: string;
  adjustments: Adjustment[];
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

/** A prepayment to deduct, with its VAT worked out. */
export interface NormalizedPrepayment extends NormalizedBreakdown {
  number: string;
  uuid?: string;
  issueDate: string;
  issueTime: string;
}

export interface Analysis {
  issues: ValidationIssue[];
  warnings: ValidationIssue[];
  currency: string;
  /** Riyals for one unit of the currency. Null for an invoice in riyals. */
  exchangeRate: bigint | null;
  lines: NormalizedLine[];
  adjustments: InvoiceAdjustment[];
  prepayments: NormalizedPrepayment[];
  breakdown: NormalizedBreakdown[];
  lineExtension: bigint;
  discounts: bigint;
  charges: bigint;
  taxExclusive: bigint;
  vat: bigint;
  vatInSar: bigint;
  /** Sum of the prepayments, including VAT. */
  prepaid: bigint;
}

const VAT_NUMBER = /^3\d{13}3$/;
const ALPHANUMERIC = /^[A-Za-z0-9]+$/;
const FOUR_DIGITS = /^\d{4}$/;
const FIVE_DIGITS = /^\d{5}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
/** The prepayment invoice can come from another system, which may write its time in UTC, with a Z. */
const PREPAYMENT_TIME = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\dZ?$/;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const UNIT_CODE = /^[A-Z0-9]{1,3}$/;
// Characters that are not allowed in XML 1.0 documents.
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;
const HUNDRED_PERCENT = 100n * 10n ** BigInt(RATE_SCALE);
const ONE_TO_ONE = 10n ** BigInt(EXCHANGE_RATE_SCALE);
const VAT_CATEGORIES: readonly VatCategory[] = ['S', 'Z', 'E', 'O'];
const DEFAULT_STANDARD_RATE = 1500n;
const STANDARD_RATES: readonly bigint[] = [DEFAULT_STANDARD_RATE, 500n];
const MAX_BILLING_REFERENCE_LENGTH = 5000;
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
  if (standard && isBlank(buyer.vatNumber) && !buyer.id) {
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

const isBlank = (text: string | undefined) => !text || (typeof text === 'string' && text.trim() === '');

function checkTransactionTypes(c: IssueCollector, input: InvoiceInput): void {
  const types = input.transaction;
  if (types === undefined) return;
  if (!types || typeof types !== 'object') {
    c.add('BR-KSA-06', 'transaction', 'Transaction types must be an object such as { export: true }.');
    return;
  }
  for (const [name, value] of Object.entries(types)) {
    if (!(TRANSACTION_TYPES as readonly string[]).includes(name)) {
      c.add('BR-KSA-06', `transaction.${name}`, `Transaction types are ${TRANSACTION_TYPES.join(', ')}.`);
    } else if (value !== undefined && typeof value !== 'boolean') {
      c.add('BR-KSA-06', `transaction.${name}`, 'A transaction type must be true or false.');
    }
  }
  if (types.selfBilled && input.kind === 'simplified') {
    c.add('BR-KSA-31', 'transaction.selfBilled', 'Simplified invoices cannot be self-billed.');
  }
  if (types.selfBilled && types.export) {
    c.add('BR-KSA-07', 'transaction.selfBilled', 'Export invoices cannot be self-billed.');
  }
  if (types.export && !isBlank(input.buyer?.vatNumber)) {
    c.add('BR-KSA-46', 'buyer.vatNumber', 'Export invoices must not have a buyer VAT number. Use buyer.id instead.');
  }
  if (types.summary && input.kind === 'simplified') {
    if (isBlank(input.buyer?.name)) c.add('BR-KSA-71', 'buyer.name', 'Simplified summary invoices need the buyer name.');
    if (input.supplyDate === undefined || input.supplyEndDate === undefined) {
      c.add('BR-KSA-72', 'supplyDate', 'Simplified summary invoices need the supply date and the supply end date.');
    }
  }
}

function checkHeader(c: IssueCollector, input: InvoiceInput, options: ValidateOptions): void {
  if (input.kind !== 'standard' && input.kind !== 'simplified') {
    c.add('BR-KSA-06', 'kind', 'Invoice kind must be "standard" or "simplified".');
  }
  const type = input.type ?? 'invoice';
  if (!Object.hasOwn(DOCUMENT_TYPE_CODES, type)) {
    c.add('BR-KSA-05', 'type', 'Document type must be "invoice", "prepayment", "credit-note" or "debit-note".');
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
  c.text(input.note, 'note', false, 'BR-KSA-F-01', 'Note');
  checkTransactionTypes(c, input);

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
    if (
      c.text(input.billingReference, 'billingReference', true, 'BR-KSA-56', 'Billing reference (original invoice number)') &&
      [...input.billingReference.trim()].length > MAX_BILLING_REFERENCE_LENGTH
    ) {
      c.add('BR-KSA-F-06-C22', 'billingReference', `Billing reference must be at most ${MAX_BILLING_REFERENCE_LENGTH} characters.`);
    }
    c.text(input.noteReason, 'noteReason', true, 'BR-KSA-17', 'Reason for the credit or debit note');
  } else {
    c.text(input.billingReference, 'billingReference', false, 'BR-KSA-56', 'Billing reference');
    c.text(input.noteReason, 'noteReason', false, 'BR-KSA-17', 'Note reason');
  }
}

/** Checks the currency and the exchange rate. An invoice in riyals has no rate. */
function analyzeCurrency(c: IssueCollector, input: InvoiceInput): Pick<Analysis, 'currency' | 'exchangeRate'> {
  const { currency = 'SAR', exchangeRate: given } = input;
  if (!CURRENCY_CODES.has(currency)) {
    c.add('BR-CL-04', 'currency', 'Currency must be an ISO 4217 code that ZATCA accepts, in capital letters, for example "USD".');
    return { currency, exchangeRate: null };
  }
  const exchangeRate = toScaled(given, EXCHANGE_RATE_SCALE);
  if (currency === 'SAR') {
    if (given !== undefined && exchangeRate !== ONE_TO_ONE) {
      c.add('FAWTARA-EXCHANGE-RATE', 'exchangeRate', 'An invoice in SAR has no exchange rate. Leave it out, or set the currency.');
    }
    return { currency, exchangeRate: null };
  }
  if (given === undefined) {
    c.add('BR-53', 'exchangeRate', `The VAT total must also be stated in SAR: give the value of 1 ${currency} in SAR.`);
  } else if (exchangeRate === null || exchangeRate === 0n) {
    c.add('FAWTARA-EXCHANGE-RATE', 'exchangeRate', 'Exchange rate must be a positive number with at most 10 decimals, for example "3.75".');
  }
  return { currency, exchangeRate };
}

/** ZATCA rule ids for the discounts and charges of a line and of the whole invoice. */
const ADJUSTMENT_RULES = {
  line: {
    discount: { amount: 'BR-41', decimals: 'BR-DEC-24', code: 'BR-CL-19' },
    charge: { amount: 'BR-43', decimals: 'BR-DEC-27', code: 'BR-KSA-20' },
  },
  invoice: {
    discount: { amount: 'BR-31', decimals: 'BR-DEC-01', code: 'BR-CL-19' },
    charge: { amount: 'BR-36', decimals: 'BR-DEC-05', code: 'BR-KSA-19' },
  },
} as const;

/** A checked discount or charge. It has an amount or a percentage, and neither when there was an issue. */
interface ParsedAdjustment {
  charge: boolean;
  path: string;
  /** VAT category and rate as given, for the discounts and charges on the whole invoice. */
  selection: VatSelection;
  amount?: bigint;
  percent?: bigint;
  reasonCode?: string;
  reason: string;
}

function parseAdjustment(
  c: IssueCollector,
  input: (DiscountInput | ChargeInput) & VatSelection,
  path: string,
  level: 'line' | 'invoice',
  charge: boolean,
): ParsedAdjustment {
  const label = charge ? 'Charge' : 'Discount';
  const rules = ADJUSTMENT_RULES[level][charge ? 'charge' : 'discount'];
  const parsed: ParsedAdjustment = { charge, path, selection: input ?? {}, reason: label };
  if (!input || typeof input !== 'object') {
    c.add(rules.amount, path, `${label} must be an object with an amount or a percentage.`);
    return parsed;
  }
  if ((input.amount === undefined) === (input.percent === undefined)) {
    c.add(rules.amount, path, `${label} needs either an amount or a percentage${input.amount === undefined ? '' : ', not both'}.`);
  } else if (input.amount !== undefined) {
    const amount = toScaled(input.amount, MONEY_SCALE);
    if (amount === null) {
      c.add(rules.decimals, `${path}.amount`, `${label} amount must be a non-negative number with at most 2 decimals.`);
    } else {
      parsed.amount = amount;
    }
  } else {
    const percent = toScaled(input.percent, RATE_SCALE);
    if (percent === null || percent > HUNDRED_PERCENT) {
      c.add('BR-KSA-DEC-01', `${path}.percent`, `${label} percentage must be between 0 and 100 with at most 2 decimals.`);
    } else {
      parsed.percent = percent;
    }
  }

  const names = charge ? CHARGE_REASONS : DISCOUNT_REASONS;
  if (input.reasonCode === undefined) {
    if (charge) c.add(rules.code, `${path}.reasonCode`, 'Charges need a reason code, for example "DL" for delivery.');
  } else if (typeof input.reasonCode !== 'string' || !Object.hasOwn(names, input.reasonCode)) {
    c.add(
      charge ? 'BR-KSA-CL-06' : rules.code,
      `${path}.reasonCode`,
      charge
        ? 'Charge reason code must be a UNTDID 7161 code that ZATCA accepts. CHARGE_REASONS lists them.'
        : 'Discount reason code must be a UNTDID 5189 code. DISCOUNT_REASONS lists them.',
    );
  } else {
    parsed.reasonCode = input.reasonCode;
    parsed.reason = names[input.reasonCode]!;
  }
  if (c.text(input.reason, `${path}.reason`, false, rules.code, `${label} reason`)) parsed.reason = input.reason.trim();
  return parsed;
}

function parseAdjustments(
  c: IssueCollector,
  owner: { discounts?: DiscountInput[]; charges?: ChargeInput[] },
  prefix: string,
  level: 'line' | 'invoice',
): ParsedAdjustment[] {
  return (['discounts', 'charges'] as const).flatMap((key) => {
    const list = owner[key];
    if (list === undefined) return [];
    if (!Array.isArray(list)) {
      c.add('FAWTARA-TYPE', `${prefix}${key}`, `${key === 'charges' ? 'Charges' : 'Discounts'} must be an array.`);
      return [];
    }
    return list.map((item, i) => parseAdjustment(c, item, `${prefix}${key}[${i}]`, level, key === 'charges'));
  });
}

/**
 * The percentage and its base, or undefined when they would make ZATCA warn about a correct amount.
 *
 * Rule BR-KSA-EN16931-03 works the amount out again with floating point numbers. For some amounts that end in half a
 * halala it gets one halala less: 5% of 2.90 is 0.145, so 0.15, but the rule gets 0.14. Both fields are optional, so
 * such a discount or charge is written as an amount only.
 */
function zatcaPercentage(amount: bigint, percent: bigint, base: bigint): Adjustment['percentage'] {
  const [p, b] = [Number(formatScaled(percent, RATE_SCALE)), Number(formatScaled(base, MONEY_SCALE))];
  const expected = Math.floor(((b * p) / 100) * 100 + 0.5);
  return expected === Number(amount) ? { percent, base } : undefined;
}

function resolveAdjustment(parsed: ParsedAdjustment, base: bigint): Adjustment {
  const { charge, reasonCode, reason, percent } = parsed;
  if (percent === undefined) return { charge, reasonCode, reason, amount: parsed.amount ?? 0n };
  const amount = divRoundHalfUp(base * percent, HUNDRED_PERCENT);
  return { charge, reasonCode, reason, amount, percentage: zatcaPercentage(amount, percent, base) };
}

function sumAdjustments(adjustments: Adjustment[], charge: boolean): bigint {
  return adjustments.reduce((sum, a) => (a.charge === charge ? sum + a.amount : sum), 0n);
}

/** ZATCA rule ids for the VAT category, rate and exemption reason of a line and of a prepayment. */
const VAT_RULES = {
  line: {
    category: 'BR-CL-18',
    zeroRate: { Z: 'BR-Z-05', E: 'BR-E-05', O: 'BR-O-05' },
    reasonCode: { Z: 'BR-KSA-69', E: 'BR-KSA-69', O: 'BR-KSA-69' },
    reasonText: 'BR-KSA-69',
    codeList: 'BR-KSA-CL-04',
    textList: 'BR-KSA-CL-05',
  },
  prepayment: {
    category: 'BR-KSA-18',
    zeroRate: { Z: 'BR-KSA-76', E: 'BR-KSA-77', O: 'BR-KSA-78' },
    reasonCode: { Z: 'BR-KSA-93', E: 'BR-KSA-94', O: 'BR-KSA-95' },
    reasonText: 'BR-KSA-96',
    codeList: 'BR-KSA-CL-07',
    textList: 'BR-KSA-96',
  },
} as const;

interface ParsedVat {
  category: VatCategory;
  /** Null when there was an issue with it. */
  rate: bigint | null;
  exemptionReasonCode?: string;
  exemptionReason?: string;
}

/** Checks the VAT category, rate and exemption reason of a line or a prepayment. */
function parseVat(c: IssueCollector, input: InvoiceLineInput | PrepaymentInput, path: string, level: 'line' | 'prepayment'): ParsedVat {
  const rules = VAT_RULES[level];
  const subject = level === 'line' ? 'lines' : 'prepayments';
  const category = input.vatCategory ?? 'S';
  const rate = toScaled(input.vatRate ?? (category === 'S' ? 15 : 0), RATE_SCALE);
  if (!VAT_CATEGORIES.includes(category)) {
    c.add(rules.category, `${path}.vatCategory`, 'VAT category must be S, Z, E or O.');
    return { category, rate };
  }
  if (rate === null || rate > HUNDRED_PERCENT) {
    c.add('BR-KSA-DEC-02', `${path}.vatRate`, 'VAT rate must be between 0 and 100 with at most 2 decimals.');
  } else if (category === 'S' && rate === 0n) {
    c.add('BR-S-05', `${path}.vatRate`, 'Category S needs a VAT rate above zero.');
  } else if (category !== 'S' && rate !== 0n) {
    c.add(rules.zeroRate[category], `${path}.vatRate`, `Category ${category} must have a VAT rate of 0.`);
  } else if (category === 'S' && !STANDARD_RATES.includes(rate)) {
    c.add('BR-KSA-84', `${path}.vatRate`, 'The VAT rate of category S must be 15 or 5.');
  }

  const parsed: ParsedVat = { category, rate };
  if (category === 'S') {
    if (input.exemptionReasonCode !== undefined || input.exemptionReason !== undefined) {
      c.add('BR-S-10', path, `Category S ${subject} must not have an exemption reason.`);
    }
    return parsed;
  }
  const code = input.exemptionReasonCode;
  const known = code ? EXEMPTION_REASONS[code] : undefined;
  if (!code) {
    c.add(rules.reasonCode[category], `${path}.exemptionReasonCode`, `Category ${category} ${subject} need an exemption reason code.`);
  } else if (!known || known.category !== category) {
    c.add(rules.codeList, `${path}.exemptionReasonCode`, `"${code}" is not a ZATCA exemption reason code for category ${category}.`);
  } else {
    parsed.exemptionReasonCode = code;
    if (known.text) {
      if (input.exemptionReason !== undefined && input.exemptionReason.trim() !== known.text) {
        c.add(rules.textList, `${path}.exemptionReason`, `The reason text for ${code} must be "${known.text}". Leave it empty to use it.`);
      }
      parsed.exemptionReason = known.text;
    } else if (c.text(input.exemptionReason, `${path}.exemptionReason`, true, rules.reasonText, 'Exemption reason text')) {
      parsed.exemptionReason = input.exemptionReason.trim();
    }
  }
  return parsed;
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
    const { category, rate, exemptionReasonCode, exemptionReason } = parseVat(c, line, path, 'line');
    const parsedAdjustments = parseAdjustments(c, line, `${path}.`, 'line');

    if (quantity !== null && unitPrice !== null && rate !== null) {
      const product = quantity * unitPrice;
      const factor = 10n ** BigInt(QUANTITY_SCALE);
      if (product % factor !== 0n) {
        c.add('BR-KSA-EN16931-11', path, 'Quantity × unit price must give an amount with at most 2 decimals.');
      }
      const gross = product / factor;
      const adjustments = parsedAdjustments.map((parsed) => resolveAdjustment(parsed, gross));
      const net = gross - sumAdjustments(adjustments, false) + sumAdjustments(adjustments, true);
      if (net < 0n) c.add('BR-KSA-F-04', `${path}.discounts`, 'The discounts are larger than the amount of the line.');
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
        adjustments,
        net,
        vat,
        total: net + vat,
      });
    }
  });
  return lines;
}

/**
 * Works out the discounts and charges on the whole invoice and moves their amounts into the VAT breakdown. A charge
 * can add a standard rate group, for example a taxed delivery of zero rated goods.
 */
function analyzeInvoiceAdjustments(
  c: IssueCollector,
  input: InvoiceInput,
  linesValid: boolean,
  breakdown: NormalizedBreakdown[],
): InvoiceAdjustment[] {
  const adjustments: InvoiceAdjustment[] = [];
  // Percentages are taken from the lines only, so the order of the discounts and charges does not matter.
  const lineGroups = breakdown.map((group) => ({ group, base: group.taxable }));
  for (const parsed of parseAdjustments(c, input, '', 'invoice')) {
    const { charge, path, selection } = parsed;
    const label = charge ? 'charge' : 'discount';
    const category = selection.vatCategory;
    if (category !== undefined && !VAT_CATEGORIES.includes(category)) {
      c.add('BR-CL-18', `${path}.vatCategory`, 'VAT category must be S, Z, E or O.');
      continue;
    }
    const rate = selection.vatRate === undefined ? undefined : toScaled(selection.vatRate, RATE_SCALE);
    if (rate === null || (rate !== undefined && rate > HUNDRED_PERCENT)) {
      c.add('BR-KSA-DEC-02', `${path}.vatRate`, 'VAT rate must be between 0 and 100 with at most 2 decimals.');
      continue;
    }
    // The breakdown of lines with issues is wrong: do not add issues that only follow from them.
    if (!linesValid) continue;
    if (parsed.amount === undefined && parsed.percent === undefined) continue;

    const selected = lineGroups.filter(
      ({ group }) => (category === undefined || group.category === category) && (rate === undefined || group.rate === rate),
    );
    if (selected.length > 1 && parsed.percent === undefined) {
      c.add(
        charge ? 'BR-37' : 'BR-32',
        path,
        `The lines have different VAT categories or rates. Say which of them this ${label} belongs to with vatCategory and vatRate.`,
      );
      continue;
    }
    if (selected.length === 0) {
      const newRate = rate ?? DEFAULT_STANDARD_RATE;
      if (!charge || parsed.percent !== undefined || (category ?? 'S') !== 'S' || !STANDARD_RATES.includes(newRate)) {
        c.add(charge ? 'BR-37' : 'BR-32', path, `No line has the VAT category and rate of this ${label}.`);
        continue;
      }
      let group = breakdown.find((g) => g.category === 'S' && g.rate === newRate);
      if (!group) breakdown.push((group = { category: 'S', rate: newRate, taxable: 0n, tax: 0n }));
      selected.push({ group, base: 0n });
    }
    for (const { group, base } of selected) {
      const adjustment = resolveAdjustment(parsed, base);
      group.taxable += charge ? adjustment.amount : -adjustment.amount;
      adjustments.push({ ...adjustment, category: group.category, rate: group.rate });
    }
  }
  if (linesValid && breakdown.some((group) => group.taxable < 0n)) {
    c.add('BR-KSA-F-04', 'discounts', 'The discounts are larger than the amount of the lines they belong to.');
  }
  return adjustments;
}

/** Checks the prepayments to deduct and works out their VAT. */
function analyzePrepayments(c: IssueCollector, input: InvoiceInput): NormalizedPrepayment[] {
  const list = input.prepayments;
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    c.add('FAWTARA-TYPE', 'prepayments', 'Prepayments must be an array.');
    return [];
  }
  if (list.length > 0 && (input.type ?? 'invoice') !== 'invoice') {
    c.add('FAWTARA-PREPAYMENT', 'prepayments', 'Prepayments can only be deducted from an invoice of the type "invoice".');
  }
  const prepayments: NormalizedPrepayment[] = [];
  const seen = new Set<string>();
  list.forEach((prepayment, i) => {
    const path = `prepayments[${i}]`;
    if (!prepayment || typeof prepayment !== 'object') {
      c.add('BR-KSA-73', path, 'A prepayment must be an object with the number, date, time and amount of the prepayment invoice.');
      return;
    }
    const { number, uuid, issueDate, issueTime } = prepayment;
    const numberValid = c.text(number, `${path}.number`, true, 'BR-KSA-73', 'Number of the prepayment invoice');
    if (uuid !== undefined && (typeof uuid !== 'string' || !UUID.test(uuid))) {
      c.add('FAWTARA-PREPAYMENT', `${path}.uuid`, 'UUID of the prepayment invoice must be a 36 character UUID.');
    }
    if (!isValidDate(issueDate)) {
      c.add('BR-KSA-73', `${path}.issueDate`, 'Issue date of the prepayment invoice must be a valid date formatted YYYY-MM-DD.');
    } else if (isValidDate(input.issueDate) && issueDate > input.issueDate) {
      c.add('FAWTARA-PREPAYMENT', `${path}.issueDate`, 'The prepayment invoice must not be issued after this invoice.');
    }
    if (typeof issueTime !== 'string' || !PREPAYMENT_TIME.test(issueTime)) {
      c.add('BR-KSA-F-05', `${path}.issueTime`, 'Issue time of the prepayment invoice must be formatted HH:MM:SS.');
    }
    const taxable = toScaled(prepayment.taxableAmount, MONEY_SCALE);
    if (prepayment.taxableAmount === undefined) {
      c.add('BR-KSA-75', `${path}.taxableAmount`, 'The amount to deduct, without VAT, is required.');
    } else if (taxable === null || taxable === 0n) {
      c.add('BR-KSA-DEC-06', `${path}.taxableAmount`, 'The amount to deduct must be a positive number with at most 2 decimals.');
    }
    const vat = parseVat(c, prepayment, path, 'prepayment');
    if (!numberValid || taxable === null || vat.rate === null) return;

    const key = `${number.trim()}|${vat.category}|${vat.rate}`;
    if (seen.has(key)) {
      c.add('FAWTARA-PREPAYMENT', path, 'This prepayment is listed twice with the same VAT category and rate. Give one entry with the sum.');
    }
    seen.add(key);
    const tax = divRoundHalfUp(taxable * vat.rate, HUNDRED_PERCENT);
    prepayments.push({ ...vat, rate: vat.rate, number: number.trim(), uuid, issueDate, issueTime, taxable, tax });
  });
  return prepayments;
}

function buildBreakdown(
  c: IssueCollector,
  input: InvoiceInput,
  lines: NormalizedLine[],
  linesValid: boolean,
  prepayments: NormalizedPrepayment[],
): { breakdown: NormalizedBreakdown[]; adjustments: InvoiceAdjustment[] } {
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
      } else if (group.exemptionReason !== line.exemptionReason) {
        c.add('FAWTARA-CATEGORY', 'lines', `All category ${line.category} lines of one invoice must use the same exemption reason: the invoice has one place for it.`);
      }
    }
  }
  const breakdown = [...groups.values()];
  const adjustments = analyzeInvoiceAdjustments(c, input, linesValid, breakdown);
  const categories = new Set(breakdown.map((group) => group.category));
  if (categories.has('O') && categories.size > 1) {
    c.add('BR-O-11', 'lines', 'An invoice with out of scope (O) lines cannot contain other VAT categories.');
  }
  // The line that deducts a prepayment has a VAT category too, and every category of the lines must be in the breakdown
  // (BR-S-01, BR-Z-01, BR-E-01). Such a group is worth zero when no other line has the category.
  for (const { category, rate, exemptionReasonCode, exemptionReason } of linesValid ? prepayments : []) {
    if (categories.has(category)) continue;
    if (category === 'O' || categories.has('O')) {
      c.add('BR-O-11', 'prepayments', 'Out of scope (O) amounts cannot be mixed with other VAT categories.');
      break;
    }
    categories.add(category);
    breakdown.push({ category, rate, taxable: 0n, tax: 0n, exemptionReasonCode, exemptionReason });
  }
  for (const group of breakdown) group.tax = divRoundHalfUp(group.taxable * group.rate, HUNDRED_PERCENT);

  const reasons = new Set(breakdown.map((b) => b.exemptionReasonCode).filter(Boolean));
  if (reasons.has('VATEX-SA-EDU') || reasons.has('VATEX-SA-HEA')) {
    if (input.buyer?.id?.scheme !== 'NAT') {
      c.add('BR-KSA-49', 'buyer.id', 'Private education or healthcare to citizens needs the buyer national ID (scheme NAT).');
    }
    if (input.kind === 'simplified' && isBlank(input.buyer?.name)) {
      c.add('BR-KSA-25', 'buyer.name', 'Private education or healthcare to citizens needs the buyer name.');
    }
  }
  return { breakdown, adjustments };
}

export function analyzeInvoice(input: InvoiceInput, options: ValidateOptions = {}): Analysis {
  const c = new IssueCollector();
  if (!input || typeof input !== 'object') {
    c.add('FAWTARA-INPUT', '', 'Invoice input must be an object.');
    return {
      issues: c.issues,
      warnings: [],
      currency: 'SAR',
      exchangeRate: null,
      lines: [],
      adjustments: [],
      prepayments: [],
      breakdown: [],
      lineExtension: 0n,
      discounts: 0n,
      charges: 0n,
      taxExclusive: 0n,
      vat: 0n,
      vatInSar: 0n,
      prepaid: 0n,
    };
  }
  checkHeader(c, input, options);
  const { currency, exchangeRate } = analyzeCurrency(c, input);
  checkSeller(c, input);
  checkBuyer(c, input);
  const issuesBeforeLines = c.issues.length;
  const lines = analyzeLines(c, input);
  const linesValid = c.issues.length === issuesBeforeLines;
  const prepayments = analyzePrepayments(c, input);
  const { breakdown, adjustments } = buildBreakdown(c, input, lines, linesValid, prepayments);
  const lineExtension = lines.reduce((sum, l) => sum + l.net, 0n);
  const discounts = sumAdjustments(adjustments, false);
  const charges = sumAdjustments(adjustments, true);
  const taxExclusive = lineExtension - discounts + charges;
  const vat = breakdown.reduce((sum, b) => sum + b.tax, 0n);
  const prepaid = prepayments.reduce((sum, p) => sum + p.taxable + p.tax, 0n);
  const vatInSar = exchangeRate === null ? vat : divRoundHalfUp(vat * exchangeRate, ONE_TO_ONE);
  const warnings = findWarnings(input, c.issues, options.now ?? new Date());
  if (c.issues.length === 0 && exchangeRate !== null && vat > 0n && vat === vatInSar) {
    const message = `The VAT total is the same in ${currency} and in SAR. Check the exchange rate.`;
    warnings.push({ code: 'BR-KSA-97', field: 'exchangeRate', message });
  }
  return {
    issues: c.issues,
    warnings,
    currency,
    exchangeRate,
    lines,
    adjustments,
    prepayments,
    breakdown,
    lineExtension,
    discounts,
    charges,
    taxExclusive,
    vat,
    vatInSar,
    prepaid,
  };
}

/** Checks an invoice against the ZATCA rules this library knows about, without building it. */
export function validateInvoice(input: InvoiceInput, options: ValidateOptions = {}): ValidationResult {
  const { issues, warnings } = analyzeInvoice(input, options);
  return { valid: issues.length === 0, issues, warnings };
}

export function totalsFromAnalysis(a: Analysis): InvoiceTotals {
  const money = (v: bigint) => formatScaled(v, MONEY_SCALE);
  const taxInclusive = a.taxExclusive + a.vat;
  return {
    currency: a.currency,
    lineExtension: money(a.lineExtension),
    discounts: money(a.discounts),
    charges: money(a.charges),
    taxExclusive: money(a.taxExclusive),
    vat: money(a.vat),
    vatInSar: money(a.vatInSar),
    taxInclusive: money(taxInclusive),
    prepaid: money(a.prepaid),
    payable: money(taxInclusive - a.prepaid),
    lines: a.lines.map((l) => ({
      discounts: money(sumAdjustments(l.adjustments, false)),
      charges: money(sumAdjustments(l.adjustments, true)),
      net: money(l.net),
      vat: money(l.vat),
      total: money(l.total),
    })),
    prepayments: a.prepayments.map((p) => ({ net: money(p.taxable), vat: money(p.tax), total: money(p.taxable + p.tax) })),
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
