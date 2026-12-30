import type { Address, BuyerIdScheme, ChargeInput, DiscountInput, InvoiceInput, ValidationIssue } from './types.js';
import { looksMistyped, MISTYPED_TIN, MISTYPED_VAT_NUMBER, VAT_NUMBER_WARNING } from './vat-number.js';

const HOUR_MS = 60 * 60 * 1000;
const RIYADH_OFFSET_MS = 3 * HOUR_MS;

/** How ZATCA expects the numbers of these identification schemes to look. */
const ID_FORMATS: Partial<Record<BuyerIdScheme, { code: string; format: RegExp; hint: string }>> = {
  TIN: { code: 'BR-KSA-F-07', format: /^3[0-9]{9}$/, hint: '10 digits that start with 3' },
  CRN: { code: 'BR-KSA-F-08', format: /^[0-9]{10}$/, hint: '10 digits' },
  '700': { code: 'BR-KSA-F-09', format: /^7[0-9]{9}$/, hint: '10 digits that start with 7' },
  NAT: { code: 'BR-KSA-F-10', format: /^1[0-9]{9}$/, hint: '10 digits that start with 1' },
  IQA: { code: 'BR-KSA-F-11', format: /^2[0-9]{9}$/, hint: '10 digits that start with 2' },
};
/** Eight digits in a row that count up, count down or stay the same, as in BR-KSA-F-13. */
const PLACEHOLDER_ID = /01234567|12345678|23456789|76543210|87654321|98765432|([0-9])\1{7}/;

/**
 * Finds what ZATCA accepts but warns about, and tax numbers that look mistyped. `issues` are the reasons to refuse the
 * invoice: a field that has one gets no warning on top of it.
 */
export function findWarnings(input: InvoiceInput, issues: ValidationIssue[], now: Date): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];
  const refused = new Set(issues.map((issue) => issue.field));
  const warn = (code: string, field: string, message: string) => {
    if (!refused.has(field)) warnings.push({ code, field, message });
  };
  // The XML has the texts without the spaces around them, and ZATCA counts characters, not UTF-16 units.
  const length = (value: unknown) => (typeof value === 'string' ? [...value.trim()].length : 0);
  const atMost = (max: number, value: unknown, code: string, field: string, label: string) => {
    if (length(value) > max) warn(code, field, `${label} should be at most ${max} characters.`);
  };
  const identification = (id: { scheme: BuyerIdScheme; value: string } | undefined, field: string) => {
    if (typeof id?.value !== 'string' || refused.has(`${field.split('.')[0]}.id.scheme`)) return;
    const value = id.value.trim();
    const expected = Object.hasOwn(ID_FORMATS, id.scheme) ? ID_FORMATS[id.scheme] : undefined;
    if (expected && !expected.format.test(value)) {
      warn(expected.code, field, `A ${id.scheme} number should be ${expected.hint}.`);
    }
    if (/^[0-9]+$/.test(value) && PLACEHOLDER_ID.test(value)) {
      warn('BR-KSA-F-13', field, 'The identification number looks made up: it has 8 repeated or consecutive digits.');
    } else if (id.scheme === 'TIN' && expected?.format.test(value) && looksMistyped(value)) {
      warn(VAT_NUMBER_WARNING, field, MISTYPED_TIN);
    }
  };
  const vatNumber = (value: unknown, field: string) => {
    if (typeof value === 'string' && value.trim() !== '' && looksMistyped(value)) warn(VAT_NUMBER_WARNING, field, MISTYPED_VAT_NUMBER);
  };
  const reasons = (list: (DiscountInput | ChargeInput)[] | undefined, code: string, field: string, label: string) => {
    if (!Array.isArray(list)) return;
    list.forEach((item, i) => atMost(1000, item?.reason, code, `${field}[${i}].reason`, label));
  };

  const standard = input.kind === 'standard';
  atMost(127, input.number, 'BR-KSA-F-06-C1', 'number', 'Invoice number');
  atMost(1000, input.note, 'BR-KSA-F-06-C2', 'note', 'Note');
  if (input.type === 'credit-note' || input.type === 'debit-note') {
    atMost(1000, input.noteReason, 'BR-KSA-F-06-C13', 'noteReason', 'Reason for the credit or debit note');
  }
  if (input.kind === 'simplified' && !refused.has('issueTime')) {
    const issued = Date.parse(`${input.issueDate}T${input.issueTime}Z`) - RIYADH_OFFSET_MS;
    if (now.getTime() - issued > 24 * HOUR_MS) {
      warn('BR-KSA-98', 'issueDate', 'Simplified invoices should be reported to ZATCA within 24 hours of the issue time.');
    }
  }

  const { seller, buyer } = input;
  vatNumber(seller?.vatNumber, 'seller.vatNumber');
  identification(seller?.id, 'seller.id.value');
  const sellerAddress: Partial<Address> = seller?.address ?? {};
  atMost(1000, sellerAddress.street, 'BR-KSA-F-06-C4', 'seller.address.street', 'Street name');
  atMost(127, sellerAddress.additionalStreet, 'BR-KSA-F-06-C6', 'seller.address.additionalStreet', 'Additional street name');
  atMost(127, sellerAddress.city, 'BR-KSA-F-06-C7', 'seller.address.city', 'City');
  atMost(127, sellerAddress.region, 'BR-KSA-F-06-C8', 'seller.address.region', 'Region');

  vatNumber(buyer?.vatNumber, 'buyer.vatNumber');
  identification(buyer?.id, 'buyer.id.value');
  atMost(1000, buyer?.name, standard ? 'BR-KSA-F-06-C12' : 'BR-KSA-F-06-C32', 'buyer.name', 'Buyer name');
  const buyerAddress: Partial<Address> = buyer?.address ?? {};
  atMost(1000, buyerAddress.street, standard ? 'BR-KSA-F-06-C23' : 'BR-KSA-F-06-C24', 'buyer.address.street', 'Street name');
  atMost(127, buyerAddress.additionalStreet, 'BR-KSA-F-06-C11', 'buyer.address.additionalStreet', 'Additional street name');
  atMost(127, buyerAddress.city, 'BR-KSA-F-06-C26', 'buyer.address.city', 'City');
  atMost(127, buyerAddress.region, 'BR-KSA-F-06-C27', 'buyer.address.region', 'Region');
  // ZATCA checks both districts with the address of a buyer in Saudi Arabia, and the buyer's in standard invoices only.
  if (buyerAddress.countryCode === 'SA') {
    atMost(127, sellerAddress.district, 'BR-KSA-F-06-C9', 'seller.address.district', 'District');
    if (standard) atMost(127, buyerAddress.district, 'BR-KSA-F-06-C29', 'buyer.address.district', 'District');
  }

  reasons(input.discounts, 'BR-KSA-F-06-C35', 'discounts', 'Discount reason');
  reasons(input.charges, 'BR-KSA-F-06-C33', 'charges', 'Charge reason');
  if (!Array.isArray(input.lines)) return warnings;
  input.lines.forEach((line, i) => {
    const path = `lines[${i}]`;
    const characters = length(line?.name);
    if (characters < 3 || characters > 1000) {
      warn('BR-KSA-F-06-C19', `${path}.name`, 'Item name should be 3 to 1000 characters.');
    }
    atMost(1000, line?.exemptionReason, 'BR-KSA-F-06-C16', `${path}.exemptionReason`, 'Exemption reason');
    reasons(line?.discounts, 'BR-KSA-F-06-C36', `${path}.discounts`, 'Discount reason');
    reasons(line?.charges, 'BR-KSA-F-06-C34', `${path}.charges`, 'Charge reason');
  });
  return warnings;
}
