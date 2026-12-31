import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildInvoice } from '../src/invoice.js';
import { computeTotals, InvoiceValidationError, validateInvoice } from '../src/validate.js';
import type { InvoiceInput } from '../src/types.js';
import { NOW, seller, simplifiedInvoice, standardInvoice } from './helpers.js';

function codes(input: InvoiceInput): string[] {
  return validateInvoice(input, { now: NOW }).issues.map((i) => i.code);
}

describe('validateInvoice', () => {
  it('accepts complete simplified and standard invoices', () => {
    const now = new Date('2026-12-20T09:15:00Z');
    assert.deepEqual(validateInvoice(simplifiedInvoice(), { now }), { valid: true, issues: [], warnings: [] });
    assert.deepEqual(validateInvoice(standardInvoice(), { now }), { valid: true, issues: [], warnings: [] });
  });

  it('checks the seller VAT number and identification', () => {
    assert.ok(codes(simplifiedInvoice({ seller: { ...seller, vatNumber: '123456789012345' } })).includes('BR-KSA-40'));
    assert.ok(codes(simplifiedInvoice({ seller: { ...seller, id: { scheme: 'XYZ' as never, value: '1' } } })).includes('BR-KSA-08'));
    assert.ok(codes(simplifiedInvoice({ seller: { ...seller, id: { scheme: 'CRN', value: '10-10' } } })).includes('BR-KSA-08'));
  });

  it('checks the Saudi national address of the seller', () => {
    const address = { ...seller.address, buildingNumber: '12', additionalNumber: '1', postalCode: '1234' };
    const found = codes(simplifiedInvoice({ seller: { ...seller, address } }));
    assert.ok(found.includes('BR-KSA-37'));
    assert.ok(found.includes('BR-KSA-64'));
    assert.ok(found.includes('BR-KSA-66'));
    const { district: _district, ...noDistrict } = seller.address;
    assert.ok(codes(simplifiedInvoice({ seller: { ...seller, address: noDistrict } })).includes('BR-KSA-09'));
    assert.ok(codes(simplifiedInvoice({ seller: { ...seller, address: { ...seller.address, countryCode: 'AE' } } })).includes('BR-KSA-38'));
  });

  it('requires buyer details, supply date and payment means on standard invoices', () => {
    assert.ok(codes(standardInvoice({ buyer: undefined })).includes('BR-07'));
    assert.ok(codes(standardInvoice({ supplyDate: undefined })).includes('BR-KSA-15'));
    assert.ok(codes(standardInvoice({ paymentMeansCode: undefined })).includes('BR-KSA-16'));
    const noAddress = standardInvoice();
    delete noAddress.buyer!.address;
    assert.ok(codes(noAddress).includes('BR-10'));
    const noId = standardInvoice();
    delete noId.buyer!.vatNumber;
    assert.ok(codes(noId).includes('FAWTARA-BUYER-ID'));
  });

  it('checks the special transaction types', () => {
    const exported = standardInvoice({ transaction: { export: true } });
    assert.deepEqual(codes(exported), ['BR-KSA-46']);
    delete exported.buyer!.vatNumber;
    exported.buyer!.id = { scheme: 'OTH', value: 'US1234' };
    assert.deepEqual(codes(exported), []);
    assert.deepEqual(codes({ ...exported, transaction: { export: true, selfBilled: true } }), ['BR-KSA-07']);
    assert.deepEqual(codes(simplifiedInvoice({ transaction: { selfBilled: true } })), ['BR-KSA-31']);
    assert.deepEqual(codes(simplifiedInvoice({ transaction: { summary: true } })), ['BR-KSA-71', 'BR-KSA-72']);
    const month = { buyer: { name: 'شركة المشتري' }, supplyDate: '2026-12-01', supplyEndDate: '2026-12-20' };
    assert.deepEqual(codes(simplifiedInvoice({ transaction: { summary: true }, ...month })), []);
    assert.deepEqual(codes(simplifiedInvoice({ transaction: { summary: true }, ...month, buyer: { name: ' ' } })), ['BR-KSA-71']);
    // A misspelled type must not be ignored: the invoice would say something else.
    assert.deepEqual(codes(simplifiedInvoice({ transaction: { exports: true } as never })), ['BR-KSA-06']);
    assert.deepEqual(codes(simplifiedInvoice({ transaction: { nominal: 'yes' } as never })), ['BR-KSA-06']);
    assert.deepEqual(codes(simplifiedInvoice({ transaction: 'export' as never })), ['BR-KSA-06']);
  });

  it('checks the length of the billing reference, which ZATCA refuses', () => {
    const note = { type: 'credit-note', noteReason: 'إرجاع', paymentMeansCode: '10' } as const;
    assert.deepEqual(codes(simplifiedInvoice({ ...note, billingReference: 'A'.repeat(5000) })), []);
    assert.deepEqual(codes(simplifiedInvoice({ ...note, billingReference: 'A'.repeat(5001) })), ['BR-KSA-F-06-C22']);
  });

  it('checks the buyer postal code when the buyer is in Saudi Arabia', () => {
    const input = standardInvoice();
    input.buyer!.address!.postalCode = '123';
    assert.ok(codes(input).includes('BR-KSA-67'));
  });

  it('requires a billing reference and a reason on credit and debit notes', () => {
    const found = codes(simplifiedInvoice({ type: 'credit-note' }));
    assert.ok(found.includes('BR-KSA-56'));
    assert.ok(found.includes('BR-KSA-17'));
    assert.deepEqual(codes(simplifiedInvoice({ type: 'debit-note', billingReference: 'SME-0001', noteReason: 'فرق سعر' })), []);
  });

  it('checks dates, time, counter and previous hash', () => {
    assert.ok(codes(simplifiedInvoice({ issueDate: '2026-02-30' })).includes('BR-KSA-F-01'));
    assert.ok(codes(simplifiedInvoice({ issueDate: '2026-12-22' })).includes('BR-KSA-04'));
    assert.ok(codes(simplifiedInvoice({ issueTime: '25:00:00' })).includes('BR-KSA-70'));
    assert.ok(codes(simplifiedInvoice({ icv: -1 })).includes('BR-KSA-34'));
    assert.ok(codes(simplifiedInvoice({ pih: 'not base64!' })).includes('BR-KSA-61'));
    assert.ok(codes(simplifiedInvoice({ uuid: 'abc' })).includes('BR-KSA-03'));
  });

  it('uses the Saudi date for the "not in the future" check', () => {
    // 22:30 UTC on the 21st is already the 22nd in Riyadh.
    const lateEvening = new Date('2026-12-21T22:30:00Z');
    assert.deepEqual(validateInvoice(simplifiedInvoice({ issueDate: '2026-12-22' }), { now: lateEvening }).issues, []);
  });

  it('checks line amounts', () => {
    assert.ok(codes(simplifiedInvoice({ lines: [] })).includes('BR-16'));
    assert.ok(codes(simplifiedInvoice({ lines: [{ name: 'x', quantity: 0, unitPrice: 1 }] })).includes('BR-KSA-F-04'));
    assert.ok(codes(simplifiedInvoice({ lines: [{ name: 'x', quantity: 1, unitPrice: '1.005' }] })).includes('BR-KSA-DEC-05'));
    assert.ok(codes(simplifiedInvoice({ lines: [{ name: 'x', quantity: '1.5', unitPrice: '10.33' }] })).includes('BR-KSA-EN16931-11'));
    assert.ok(codes(simplifiedInvoice({ lines: [{ name: 'x', quantity: 1, unitPrice: 1, vatRate: 101 }] })).includes('BR-KSA-DEC-02'));
    assert.ok(codes(simplifiedInvoice({ lines: [{ name: 'x', quantity: 1, unitPrice: 1, vatRate: 0 }] })).includes('BR-S-05'));
    // ZATCA has two standard rates.
    assert.deepEqual(codes(simplifiedInvoice({ lines: [{ name: 'x', quantity: 1, unitPrice: 1, vatRate: 10 }] })), ['BR-KSA-84']);
    assert.deepEqual(codes(simplifiedInvoice({ lines: [{ name: 'x', quantity: 1, unitPrice: 1, vatRate: 5 }] })), []);
  });

  it('checks exemption reasons', () => {
    const line = { name: 'دواء', quantity: 1, unitPrice: 10 };
    assert.ok(codes(simplifiedInvoice({ lines: [{ ...line, vatCategory: 'Z' }] })).includes('BR-KSA-69'));
    assert.ok(codes(simplifiedInvoice({ lines: [{ ...line, vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-29' }] })).includes('BR-KSA-CL-04'));
    assert.ok(
      codes(simplifiedInvoice({ lines: [{ ...line, vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35', exemptionReason: 'Medicine' }] })).includes(
        'BR-KSA-CL-05',
      ),
    );
    assert.deepEqual(codes(simplifiedInvoice({ lines: [{ ...line, vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' }] })), []);
    assert.ok(codes(simplifiedInvoice({ lines: [{ ...line, vatCategory: 'Z', vatRate: 5, exemptionReasonCode: 'VATEX-SA-35' }] })).includes('BR-Z-05'));
    assert.ok(codes(simplifiedInvoice({ lines: [{ ...line, exemptionReasonCode: 'VATEX-SA-35' }] })).includes('BR-S-10'));
  });

  it('does not mix out of scope lines with other categories', () => {
    const lines = [
      { name: 'خدمة', quantity: 1, unitPrice: 10 },
      { name: 'تعويض', quantity: 1, unitPrice: 5, vatCategory: 'O' as const, exemptionReasonCode: 'VATEX-SA-OOS', exemptionReason: 'تعويض غير خاضع' },
    ];
    assert.ok(codes(simplifiedInvoice({ lines })).includes('BR-O-11'));
  });

  it('reads a buyer field of only spaces as empty', () => {
    const { buyer } = standardInvoice();
    assert.deepEqual(codes(standardInvoice({ buyer: { ...buyer, vatNumber: ' ' } as typeof buyer })), ['FAWTARA-BUYER-ID']);
    assert.deepEqual(codes(standardInvoice({ buyer: { ...buyer, vatNumber: ' ', id: { scheme: 'CRN', value: '1010010000' } } as typeof buyer })), []);
    const xml = (buyer: InvoiceInput['buyer']) => buildInvoice(simplifiedInvoice({ buyer }), { now: NOW }).xml;
    assert.equal(xml({ name: ' ', vatNumber: '' }), xml(undefined));
    assert.equal(xml({ name: 'محمد', vatNumber: ' ' }), xml({ name: 'محمد' }));
  });

  it('does not lose the reason of an out of scope line', () => {
    const line = (exemptionReason: string) => ({ name: 'تعويض', quantity: 1, unitPrice: 5, vatCategory: 'O' as const, exemptionReasonCode: 'VATEX-SA-OOS', exemptionReason });
    assert.deepEqual(codes(simplifiedInvoice({ lines: [line('تعويض غير خاضع'), line('توريد خارج المملكة')] })), ['FAWTARA-CATEGORY']);
    assert.deepEqual(codes(simplifiedInvoice({ lines: [line('تعويض غير خاضع'), line(' تعويض غير خاضع ')] })), []);
  });

  it('requires the national ID for private education and healthcare to citizens', () => {
    const lines = [{ name: 'رسوم دراسية', quantity: 1, unitPrice: 1000, vatCategory: 'Z' as const, exemptionReasonCode: 'VATEX-SA-EDU' }];
    const found = codes(simplifiedInvoice({ lines }));
    assert.ok(found.includes('BR-KSA-49'));
    assert.ok(found.includes('BR-KSA-25'));
    assert.deepEqual(codes(simplifiedInvoice({ lines, buyer: { name: 'محمد', id: { scheme: 'NAT', value: '1000000008' } } })), []);
    assert.deepEqual(codes(simplifiedInvoice({ lines, buyer: { name: ' ', id: { scheme: 'NAT', value: '1000000008' } } })), ['BR-KSA-25']);
  });

  it('rejects characters XML cannot carry', () => {
    assert.ok(codes(simplifiedInvoice({ note: 'bad\u0001text' })).includes('FAWTARA-XML-CHAR'));
  });
});

describe('computeTotals', () => {
  it('rounds line VAT half up and sums the breakdown per category', () => {
    const totals = computeTotals(simplifiedInvoice(), { now: NOW });
    assert.deepEqual(totals.lines, [
      { discounts: '0.00', charges: '0.00', net: '3500.00', vat: '525.00', total: '4025.00' },
      { discounts: '0.00', charges: '0.00', net: '136.50', vat: '20.48', total: '156.98' },
    ]);
    // Document VAT is computed on the category total: 3636.50 * 15% = 545.475 -> 545.48
    assert.equal(totals.lineExtension, '3636.50');
    assert.equal(totals.vat, '545.48');
    assert.equal(totals.taxInclusive, '4181.98');
    assert.equal(totals.payable, '4181.98');
    assert.deepEqual(totals.breakdown, [{ category: 'S', rate: '15.00', taxableAmount: '3636.50', taxAmount: '545.48' }]);
  });

  it('handles decimal quantities and several categories', () => {
    const totals = computeTotals(
      simplifiedInvoice({
        lines: [
          { name: 'وقود', quantity: '12.5', unitPrice: '2.18', unitCode: 'LTR' },
          { name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' },
        ],
      }),
      { now: NOW },
    );
    assert.equal(totals.lines[0]!.net, '27.25');
    assert.equal(totals.breakdown.length, 2);
    assert.deepEqual(totals.breakdown[1], {
      category: 'Z',
      rate: '0.00',
      taxableAmount: '49.00',
      taxAmount: '0.00',
      exemptionReasonCode: 'VATEX-SA-35',
      exemptionReason: 'Medicines and medical equipment',
    });
  });

  it('throws InvoiceValidationError with the issues', () => {
    assert.throws(
      () => computeTotals(simplifiedInvoice({ lines: [] }), { now: NOW }),
      (err: unknown) => err instanceof InvoiceValidationError && err.issues.some((i) => i.code === 'BR-16'),
    );
  });
});
