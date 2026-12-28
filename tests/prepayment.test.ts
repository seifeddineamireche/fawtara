import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EXEMPTION_REASONS } from '../src/codes.js';
import { buildInvoice, signInvoice } from '../src/invoice.js';
import { decodeQr } from '../src/qr.js';
import type { InvoiceInput, InvoiceLineInput, PrepaymentInput } from '../src/types.js';
import { computeTotals, validateInvoice } from '../src/validate.js';
import { checkAmounts, hashInputFromXml, makeTestSigner, NOW, simplifiedInvoice, standardInvoice } from './helpers.js';

const compact = (input: InvoiceInput) => buildInvoice(input, { now: NOW }).xml.replace(/>\s+</g, '><').trimEnd();
const issues = (input: InvoiceInput) => validateInvoice(input, { now: NOW }).issues.map((i) => `${i.code} ${i.field}`);

const service: InvoiceLineInput = { name: 'خدمة استشارية', quantity: 1, unitPrice: '200.00' };
const medicine: InvoiceLineInput = { name: 'دواء', quantity: 1, unitPrice: '80.00', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' };
const advance: PrepaymentInput = { number: 'ADV-0001', issueDate: '2026-12-01', issueTime: '12:28:17', taxableAmount: '86.96' };
const finalInvoice = (prepayments: PrepaymentInput[] | undefined, overrides: Partial<InvoiceInput> = {}) =>
  standardInvoice({ lines: [service], prepayments, ...overrides });
const withAdvance = (overrides: Partial<PrepaymentInput>) => finalInvoice([{ ...advance, ...overrides }]);

describe('prepayment invoices', () => {
  it('has the type code 386, standard and simplified', () => {
    assert.match(compact(standardInvoice({ type: 'prepayment' })), /<cbc:InvoiceTypeCode name="0100000">386<\/cbc:InvoiceTypeCode>/);
    assert.match(compact(simplifiedInvoice({ type: 'prepayment' })), /<cbc:InvoiceTypeCode name="0200000">386<\/cbc:InvoiceTypeCode>/);
  });

  it('is an ordinary invoice apart from that', () => {
    const [invoice, prepayment] = (['invoice', 'prepayment'] as const).map((type) => compact(standardInvoice({ type })));
    assert.equal(prepayment!.replace('>386<', '>388<'), invoice);
  });

  it('needs no supply date, because nothing is supplied yet', () => {
    assert.deepEqual(issues(standardInvoice({ type: 'prepayment', supplyDate: undefined })), []);
    assert.deepEqual(issues(standardInvoice({ supplyDate: undefined })), ['BR-KSA-15 supplyDate']);
  });
});

describe('deducting prepayments', () => {
  it("gives the amounts of ZATCA's example with one prepayment", () => {
    const totals = computeTotals(finalInvoice([advance]), { now: NOW });
    // The invoice is still for the whole supply. Only the amount due is lower.
    assert.deepEqual([totals.taxExclusive, totals.vat, totals.taxInclusive], ['200.00', '30.00', '230.00']);
    assert.deepEqual([totals.prepaid, totals.payable], ['100.00', '130.00']);
    assert.deepEqual(totals.prepayments, [{ net: '86.96', vat: '13.04', total: '100.00' }]);
    assert.equal(totals.lines.length, 1);
    assert.deepEqual(totals.breakdown, [{ category: 'S', rate: '15.00', taxableAmount: '200.00', taxAmount: '30.00' }]);
  });

  it('writes the prepaid amount and an extra line that is worth zero', () => {
    const uuid = '8e6000cf-1a98-4174-b3e7-b5d5954bc10d';
    const xml = compact(withAdvance({ uuid }));
    assert.ok(
      xml.includes(
        '<cbc:TaxInclusiveAmount currencyID="SAR">230.00</cbc:TaxInclusiveAmount>' +
          '<cbc:PrepaidAmount currencyID="SAR">100.00</cbc:PrepaidAmount>' +
          '<cbc:PayableAmount currencyID="SAR">130.00</cbc:PayableAmount></cac:LegalMonetaryTotal>',
      ),
    );
    const vat = '<cbc:ID>S</cbc:ID><cbc:Percent>15.00</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>';
    assert.ok(
      xml.endsWith(
        '<cac:InvoiceLine><cbc:ID>2</cbc:ID><cbc:InvoicedQuantity unitCode="PCE">0.00</cbc:InvoicedQuantity>' +
          '<cbc:LineExtensionAmount currencyID="SAR">0.00</cbc:LineExtensionAmount>' +
          `<cac:DocumentReference><cbc:ID>ADV-0001</cbc:ID><cbc:UUID>${uuid}</cbc:UUID><cbc:IssueDate>2026-12-01</cbc:IssueDate>` +
          '<cbc:IssueTime>12:28:17</cbc:IssueTime><cbc:DocumentTypeCode>386</cbc:DocumentTypeCode></cac:DocumentReference>' +
          '<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">0.00</cbc:TaxAmount><cbc:RoundingAmount currencyID="SAR">0.00</cbc:RoundingAmount>' +
          '<cac:TaxSubtotal><cbc:TaxableAmount currencyID="SAR">86.96</cbc:TaxableAmount><cbc:TaxAmount currencyID="SAR">13.04</cbc:TaxAmount>' +
          `<cac:TaxCategory>${vat}</cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>` +
          `<cac:Item><cbc:Name>Prepayment adjustment</cbc:Name><cac:ClassifiedTaxCategory>${vat}</cac:ClassifiedTaxCategory></cac:Item>` +
          '<cac:Price><cbc:PriceAmount currencyID="SAR">0.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine></Invoice>',
      ),
    );
    assert.doesNotMatch(compact(finalInvoice([advance])), /<cac:DocumentReference><cbc:ID>[^<]*<\/cbc:ID><cbc:UUID>/);
  });

  it("deducts several prepayments with other categories and rates, as in ZATCA's second example", () => {
    const input = finalInvoice([
      { ...advance, taxableAmount: 40, vatCategory: 'E', exemptionReasonCode: 'VATEX-SA-29' },
      { ...advance, taxableAmount: '10' },
      { ...advance, number: 'ADV-0002', taxableAmount: '50.00', vatRate: 5 },
    ]);
    const totals = computeTotals(input, { now: NOW });
    assert.deepEqual(totals.prepayments.map((p) => p.total), ['40.00', '11.50', '52.50']);
    assert.deepEqual([totals.taxInclusive, totals.prepaid, totals.payable], ['230.00', '104.00', '126.00']);
    const xml = compact(input);
    assert.deepEqual([...xml.matchAll(/<cac:InvoiceLine><cbc:ID>(\d+)</g)].map((m) => m[1]), ['1', '2', '3', '4']);
    checkAmounts(xml);
  });

  it('gives the exemption reason of a prepayment without standard rate, and a VAT breakdown group worth zero', () => {
    const input = withAdvance({ taxableAmount: 40, vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' });
    const reason = EXEMPTION_REASONS['VATEX-SA-35']!.text!;
    assert.deepEqual(computeTotals(input, { now: NOW }).breakdown[1], {
      category: 'Z',
      rate: '0.00',
      taxableAmount: '0.00',
      taxAmount: '0.00',
      exemptionReasonCode: 'VATEX-SA-35',
      exemptionReason: reason,
    });
    const line = compact(input).split('<cac:InvoiceLine>')[2]!;
    assert.ok(line.includes('<cbc:TaxExemptionReasonCode>VATEX-SA-35</cbc:TaxExemptionReasonCode><cbc:TaxExemptionReason>'));
    // No extra group when a line of the invoice has the category already.
    const mixed = finalInvoice([{ ...advance, vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-32' }], { lines: [service, medicine] });
    assert.deepEqual(computeTotals(mixed, { now: NOW }).breakdown.map((b) => b.exemptionReasonCode), [undefined, 'VATEX-SA-35']);
  });

  it('can take more than the invoice is worth, as ZATCA allows', () => {
    const input = finalInvoice([{ ...advance, taxableAmount: 100000 }], { lines: [{ ...service, unitPrice: 80000 }] });
    const totals = computeTotals(input, { now: NOW });
    assert.deepEqual([totals.taxInclusive, totals.prepaid, totals.payable], ['92000.00', '115000.00', '-23000.00']);
    assert.match(compact(input), /<cbc:PayableAmount currencyID="SAR">-23000\.00</);
    assert.equal(computeTotals(finalInvoice([{ ...advance, taxableAmount: 200 }]), { now: NOW }).payable, '0.00');
  });

  it('works on simplified invoices, with the amount due and the whole VAT in the QR code', () => {
    const signed = signInvoice(simplifiedInvoice({ lines: [service], prepayments: [advance] }), makeTestSigner(), { now: NOW });
    const qr = decodeQr(signed.qr);
    // As in ZATCA's samples "Advance Payment adjustments": 2185.00 with VAT, 1150.00 prepaid, and 1035.00 in the QR code.
    assert.deepEqual([qr.total, qr.vatTotal, signed.totals.taxInclusive], ['130.00', '30.00', '230.00']);
    assert.equal(createHash('sha256').update(hashInputFromXml(signed.xml)).digest('base64'), signed.invoiceHash);
  });

  it('changes nothing without prepayments', () => {
    assert.equal(compact(finalInvoice([])), compact(finalInvoice(undefined)));
    assert.doesNotMatch(compact(finalInvoice([])), /PrepaidAmount|DocumentTypeCode/);
  });

  it('can deduct what the totals of the prepayment invoice say', () => {
    const paid = simplifiedInvoice({ type: 'prepayment', number: 'ADV-0009', issueDate: '2026-12-05', lines: [service, medicine] });
    const { totals, uuid } = buildInvoice(paid, { now: NOW });
    const prepayments = totals.breakdown.map((b) => ({
      number: paid.number,
      uuid,
      issueDate: paid.issueDate,
      issueTime: paid.issueTime,
      taxableAmount: b.taxableAmount,
      vatCategory: b.category,
      vatRate: b.rate,
      exemptionReasonCode: b.exemptionReasonCode,
      exemptionReason: b.exemptionReason,
    }));
    const final = computeTotals(simplifiedInvoice({ lines: [service, medicine], prepayments }), { now: NOW });
    assert.deepEqual([final.prepaid, final.payable], [totals.payable, '0.00']);
  });

  it('gives correct amounts for many prepayments', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 400; i++) {
      const prepayments = Array.from({ length: 1 + random(3) }, (_, n): PrepaymentInput => {
        const base = { ...advance, number: `ADV-${n}`, taxableAmount: (1 + random(5_000_000)) / 100 };
        return [base, { ...base, vatRate: 5 }, { ...base, vatCategory: 'Z' as const, exemptionReasonCode: 'VATEX-SA-32' }][random(3)]!;
      });
      const lines = [[service], [medicine], [service, medicine]][random(3)]!;
      checkAmounts(compact(finalInvoice(prepayments, { lines: lines.map((l) => ({ ...l, unitPrice: (1 + random(9_000_000)) / 100 })) })));
    }
  });
});

describe('checks on prepayments', () => {
  it('needs the number, date, time and amount of the prepayment invoice', () => {
    assert.deepEqual(issues(finalInvoice([{} as PrepaymentInput])), [
      'BR-KSA-73 prepayments[0].number',
      'BR-KSA-73 prepayments[0].issueDate',
      'BR-KSA-F-05 prepayments[0].issueTime',
      'BR-KSA-75 prepayments[0].taxableAmount',
    ]);
    assert.deepEqual(issues(finalInvoice([null as unknown as PrepaymentInput])), ['BR-KSA-73 prepayments[0]']);
    assert.deepEqual(issues(finalInvoice(advance as unknown as PrepaymentInput[])), ['FAWTARA-TYPE prepayments']);
    assert.deepEqual(issues(withAdvance({ issueDate: '2026-02-30' })), ['BR-KSA-73 prepayments[0].issueDate']);
    assert.deepEqual(issues(withAdvance({ issueTime: '12:28' })), ['BR-KSA-F-05 prepayments[0].issueTime']);
    assert.deepEqual(issues(withAdvance({ issueTime: '12:28:17Z' })), []);
    assert.deepEqual(issues(withAdvance({ uuid: 'ADV-0001' })), ['FAWTARA-PREPAYMENT prepayments[0].uuid']);
  });

  it('refuses amounts that are zero, negative or too precise', () => {
    for (const taxableAmount of [0, '0.00', -1, '86.956', 'abc']) {
      assert.deepEqual(issues(withAdvance({ taxableAmount })), ['BR-KSA-DEC-06 prepayments[0].taxableAmount']);
    }
  });

  it('checks the VAT category, rate and exemption reason', () => {
    const code = 'VATEX-SA-35';
    assert.deepEqual(issues(withAdvance({ vatRate: 10 })), ['BR-KSA-84 prepayments[0].vatRate']);
    assert.deepEqual(issues(withAdvance({ vatCategory: 'X' as 'S' })), ['BR-KSA-18 prepayments[0].vatCategory']);
    assert.deepEqual(issues(withAdvance({ vatCategory: 'Z', vatRate: 15, exemptionReasonCode: code })), ['BR-KSA-76 prepayments[0].vatRate']);
    assert.deepEqual(issues(withAdvance({ vatCategory: 'Z' })), ['BR-KSA-93 prepayments[0].exemptionReasonCode']);
    assert.deepEqual(issues(withAdvance({ vatCategory: 'E' })), ['BR-KSA-94 prepayments[0].exemptionReasonCode']);
    assert.deepEqual(issues(withAdvance({ vatCategory: 'E', exemptionReasonCode: code })), ['BR-KSA-CL-07 prepayments[0].exemptionReasonCode']);
    assert.deepEqual(issues(withAdvance({ exemptionReasonCode: code })), ['BR-S-10 prepayments[0]']);
  });

  it('refuses out of scope amounts next to other categories', () => {
    const outOfScope = { vatCategory: 'O', exemptionReasonCode: 'VATEX-SA-OOS', exemptionReason: 'خارج النطاق' } as const;
    assert.deepEqual(issues(withAdvance(outOfScope)), ['BR-O-11 prepayments']);
    assert.deepEqual(issues(finalInvoice([advance], { lines: [{ ...service, ...outOfScope }] })), ['BR-O-11 prepayments']);
    assert.deepEqual(issues(finalInvoice([{ ...advance, ...outOfScope }], { lines: [{ ...service, ...outOfScope }] })), []);
  });

  it('refuses the same prepayment twice, and one that is issued after the invoice', () => {
    assert.deepEqual(issues(finalInvoice([advance, { ...advance, number: ' ADV-0001 ', vatRate: '15.00' }])), ['FAWTARA-PREPAYMENT prepayments[1]']);
    assert.deepEqual(issues(finalInvoice([advance, { ...advance, vatRate: 5 }, { ...advance, number: 'ADV-0002' }])), []);
    assert.deepEqual(issues(withAdvance({ issueDate: '2026-12-21' })), ['FAWTARA-PREPAYMENT prepayments[0].issueDate']);
    assert.deepEqual(issues(withAdvance({ issueDate: '2026-12-20' })), []);
  });

  it('deducts them from invoices only', () => {
    const note = { type: 'credit-note', billingReference: 'STD-0001', noteReason: 'إلغاء' } as const;
    assert.deepEqual(issues(finalInvoice([advance], note)), ['FAWTARA-PREPAYMENT prepayments']);
    assert.deepEqual(issues(finalInvoice([advance], { type: 'prepayment' })), ['FAWTARA-PREPAYMENT prepayments']);
    assert.deepEqual(issues(finalInvoice([], note)), []);
  });
});
