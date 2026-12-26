import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CHARGE_REASONS, DISCOUNT_REASONS } from '../src/codes.js';
import { buildInvoice, signInvoice } from '../src/invoice.js';
import { decodeQr } from '../src/qr.js';
import type { InvoiceInput, InvoiceLineInput } from '../src/types.js';
import { computeTotals, validateInvoice } from '../src/validate.js';
import { checkAmounts, makeTestSigner, NOW, simplifiedInvoice } from './helpers.js';

const medicine: InvoiceLineInput = { name: 'دواء', quantity: 1, unitPrice: '80.00', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' };
const shirt: InvoiceLineInput = { name: 'قميص', quantity: 2, unitPrice: '50.00' };

const totals = (overrides: Partial<InvoiceInput>) => computeTotals(simplifiedInvoice(overrides), { now: NOW });
const xml = (overrides: Partial<InvoiceInput>) => buildInvoice(simplifiedInvoice(overrides), { now: NOW }).xml.replace(/>\s+</g, '><');
const issues = (overrides: Partial<InvoiceInput>) =>
  validateInvoice(simplifiedInvoice(overrides), { now: NOW }).issues.map((i) => `${i.code} ${i.field}`);
const line = (overrides: Partial<InvoiceLineInput>) => ({ lines: [{ ...shirt, ...overrides }] });

describe('discounts and charges on a line', () => {
  it('takes them from the line net amount, so VAT is on the lower price', () => {
    const t = totals(line({ discounts: [{ percent: 10 }, { amount: '5.00' }], charges: [{ amount: '3.00', reasonCode: 'PC' }] }));
    assert.deepEqual(t.lines, [{ discounts: '15.00', charges: '3.00', net: '88.00', vat: '13.20', total: '101.20' }]);
    // Already in the line net amount, so not in the totals of the invoice (BT-107, BT-108).
    assert.deepEqual([t.discounts, t.charges, t.lineExtension, t.taxExclusive, t.payable], ['0.00', '0.00', '88.00', '88.00', '101.20']);
  });

  it('writes them between the net amount and the VAT of the line, without a VAT category', () => {
    const out = xml(line({ discounts: [{ percent: 10, reason: 'عرض الصيف' }], charges: [{ amount: 3, reasonCode: 'PC' }] }));
    assert.ok(
      out.includes(
        '<cbc:LineExtensionAmount currencyID="SAR">93.00</cbc:LineExtensionAmount>' +
          '<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator>' +
          '<cbc:AllowanceChargeReason>عرض الصيف</cbc:AllowanceChargeReason>' +
          '<cbc:MultiplierFactorNumeric>10.00</cbc:MultiplierFactorNumeric>' +
          '<cbc:Amount currencyID="SAR">10.00</cbc:Amount><cbc:BaseAmount currencyID="SAR">100.00</cbc:BaseAmount></cac:AllowanceCharge>' +
          '<cac:AllowanceCharge><cbc:ChargeIndicator>true</cbc:ChargeIndicator>' +
          '<cbc:AllowanceChargeReasonCode>PC</cbc:AllowanceChargeReasonCode><cbc:AllowanceChargeReason>Packing</cbc:AllowanceChargeReason>' +
          '<cbc:Amount currencyID="SAR">3.00</cbc:Amount></cac:AllowanceCharge>' +
          '<cac:TaxTotal>',
      ),
    );
    assert.doesNotMatch(out, /AllowanceTotalAmount|ChargeTotalAmount/);
  });

  it('refuses a discount that is larger than the line', () => {
    assert.deepEqual(issues(line({ discounts: [{ amount: '100.01' }] })), ['BR-KSA-F-04 lines[0].discounts']);
    assert.deepEqual(issues(line({ discounts: [{ percent: 100 }] })), []);
  });
});

describe('discounts and charges on the whole invoice', () => {
  it('lowers and raises the taxable amount', () => {
    const t = totals({ lines: [shirt], discounts: [{ percent: 10 }], charges: [{ amount: '25.00', reasonCode: 'DL' }] });
    assert.deepEqual(t, {
      lineExtension: '100.00',
      discounts: '10.00',
      charges: '25.00',
      taxExclusive: '115.00',
      vat: '17.25',
      taxInclusive: '132.25',
      payable: '132.25',
      lines: [{ discounts: '0.00', charges: '0.00', net: '100.00', vat: '15.00', total: '115.00' }],
      breakdown: [{ category: 'S', rate: '15.00', taxableAmount: '115.00', taxAmount: '17.25' }],
    });
  });

  it('writes them with their VAT category before the tax totals', () => {
    const out = xml({ lines: [shirt], discounts: [{ amount: 10, reasonCode: '95' }], charges: [{ amount: 25, reasonCode: 'DL', reason: 'توصيل' }] });
    const vat =
      '<cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>15.00</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>';
    assert.ok(
      out.includes(
        '<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator>' +
          '<cbc:AllowanceChargeReasonCode>95</cbc:AllowanceChargeReasonCode><cbc:AllowanceChargeReason>Discount</cbc:AllowanceChargeReason>' +
          `<cbc:Amount currencyID="SAR">10.00</cbc:Amount>${vat}</cac:AllowanceCharge>` +
          '<cac:AllowanceCharge><cbc:ChargeIndicator>true</cbc:ChargeIndicator>' +
          '<cbc:AllowanceChargeReasonCode>DL</cbc:AllowanceChargeReasonCode><cbc:AllowanceChargeReason>توصيل</cbc:AllowanceChargeReason>' +
          `<cbc:Amount currencyID="SAR">25.00</cbc:Amount>${vat}</cac:AllowanceCharge><cac:TaxTotal>`,
      ),
    );
    assert.ok(
      out.includes(
        '<cbc:TaxInclusiveAmount currencyID="SAR">132.25</cbc:TaxInclusiveAmount>' +
          '<cbc:AllowanceTotalAmount currencyID="SAR">10.00</cbc:AllowanceTotalAmount>' +
          '<cbc:ChargeTotalAmount currencyID="SAR">25.00</cbc:ChargeTotalAmount>' +
          '<cbc:PayableAmount currencyID="SAR">132.25</cbc:PayableAmount>',
      ),
    );
  });

  it('takes a percentage from the net amounts of the lines, whatever comes before it', () => {
    const lines = [{ ...shirt, discounts: [{ amount: 20 }] }];
    const out = xml({ lines, discounts: [{ amount: 30 }, { percent: 50 }], charges: [{ percent: 10, reasonCode: 'SAA' }] });
    const written = [...out.matchAll(/<cbc:Amount currencyID="SAR">([\d.]+)<\/cbc:Amount><cbc:BaseAmount currencyID="SAR">([\d.]+)</g)];
    assert.deepEqual(written.map((m) => [m[1], m[2]]), [['40.00', '80.00'], ['8.00', '80.00']]);
  });

  it('applies a percentage to each VAT category, and asks where an amount belongs', () => {
    const t = totals({ lines: [shirt, medicine], discounts: [{ percent: 10 }] });
    assert.deepEqual(
      t.breakdown.map((b) => [b.category, b.taxableAmount, b.taxAmount]),
      [['S', '90.00', '13.50'], ['Z', '72.00', '0.00']],
    );
    assert.deepEqual([t.discounts, t.payable], ['18.00', '175.50']);
    assert.deepEqual(issues({ lines: [shirt, medicine], discounts: [{ amount: 10 }] }), ['BR-32 discounts[0]']);
    assert.equal(totals({ lines: [shirt, medicine], discounts: [{ amount: 10, vatCategory: 'Z' }] }).vat, '15.00');
    const reduced = { ...shirt, vatRate: 5 };
    assert.deepEqual(issues({ lines: [shirt, reduced], discounts: [{ amount: 10, vatCategory: 'S' }] }), ['BR-32 discounts[0]']);
    assert.equal(totals({ lines: [shirt, reduced], discounts: [{ amount: 10, vatRate: 5 }] }).vat, '19.50');
  });

  it('can tax the delivery of zero rated goods', () => {
    const t = totals({ lines: [medicine], charges: [{ amount: 20, reasonCode: 'DL', vatCategory: 'S' }] });
    assert.deepEqual(
      t.breakdown.map((b) => [b.category, b.rate, b.taxableAmount, b.taxAmount]),
      [['Z', '0.00', '80.00', '0.00'], ['S', '15.00', '20.00', '3.00']],
    );
    assert.equal(t.payable, '103.00');
    // Without a category the charge follows the goods.
    assert.equal(totals({ lines: [medicine], charges: [{ amount: 20, reasonCode: 'DL' }] }).vat, '0.00');
  });

  it('refuses a VAT category that no line has', () => {
    const charge = { reasonCode: 'DL' };
    assert.deepEqual(issues({ lines: [medicine], discounts: [{ amount: 1, vatCategory: 'S' }] }), ['BR-32 discounts[0]']);
    assert.deepEqual(issues({ lines: [shirt], charges: [{ ...charge, amount: 1, vatCategory: 'Z' }] }), ['BR-37 charges[0]']);
    assert.deepEqual(issues({ lines: [medicine], charges: [{ ...charge, percent: 5, vatCategory: 'S' }] }), ['BR-37 charges[0]']);
    assert.deepEqual(issues({ lines: [medicine], charges: [{ ...charge, amount: 1, vatRate: 10 }] }), ['BR-37 charges[0]']);
    const outOfScope: InvoiceLineInput = { name: 'x', quantity: 1, unitPrice: 9, vatCategory: 'O', exemptionReasonCode: 'VATEX-SA-OOS', exemptionReason: 'x' };
    assert.deepEqual(issues({ lines: [outOfScope], charges: [{ ...charge, amount: 1, vatCategory: 'S' }] }), ['BR-O-11 lines']);
  });

  it('refuses discounts that are larger than the lines they belong to', () => {
    assert.deepEqual(issues({ lines: [shirt], discounts: [{ amount: '100.01' }] }), ['BR-KSA-F-04 discounts']);
    assert.deepEqual(issues({ lines: [shirt, medicine], discounts: [{ amount: 90, vatCategory: 'Z' }] }), ['BR-KSA-F-04 discounts']);
  });

  it('puts the total after the discount in the QR code', () => {
    const signed = signInvoice(simplifiedInvoice({ lines: [shirt], discounts: [{ percent: 10 }] }), makeTestSigner(), { now: NOW });
    const qr = decodeQr(signed.qr);
    assert.deepEqual([qr.total, qr.vatTotal], ['103.50', '13.50']);
  });

  it('adds no issues that only follow from a line with an issue', () => {
    const lines = [{ ...shirt, quantity: 0 }, medicine];
    assert.deepEqual(issues({ lines, discounts: [{ amount: 90, vatCategory: 'S' }] }), ['BR-KSA-F-04 lines[0].quantity']);
    // The only standard rate line has no usable price, so it is not in the breakdown.
    const noPrice = [{ ...shirt, unitPrice: 'x' }, medicine];
    assert.deepEqual(issues({ lines: noPrice, discounts: [{ amount: 1, vatCategory: 'S' }] }), ['BR-KSA-DEC-05 lines[0].unitPrice']);
  });
});

describe('checks of a discount or charge', () => {
  it('needs either an amount or a percentage', () => {
    assert.deepEqual(issues(line({ discounts: [{}] })), ['BR-41 lines[0].discounts[0]']);
    assert.deepEqual(issues(line({ charges: [{ reasonCode: 'DL', amount: 1, percent: 1 }] })), ['BR-43 lines[0].charges[0]']);
    assert.deepEqual(issues({ discounts: [{ reason: 'x' }] }), ['BR-31 discounts[0]']);
    assert.deepEqual(issues({ charges: [{ reasonCode: 'DL' }] }), ['BR-36 charges[0]']);
    assert.deepEqual(issues({ discounts: [null as never] }), ['BR-31 discounts[0]']);
    assert.deepEqual(issues({ discounts: { amount: 1 } as never }), ['FAWTARA-TYPE discounts']);
  });

  it('checks amounts and percentages', () => {
    assert.deepEqual(issues({ discounts: [{ amount: '1.005' }] }), ['BR-DEC-01 discounts[0].amount']);
    assert.deepEqual(issues({ discounts: [{ amount: -1 }] }), ['BR-DEC-01 discounts[0].amount']);
    assert.deepEqual(issues(line({ discounts: [{ amount: 'x' }] })), ['BR-DEC-24 lines[0].discounts[0].amount']);
    assert.deepEqual(issues({ discounts: [{ percent: '100.01' }] }), ['BR-KSA-DEC-01 discounts[0].percent']);
    assert.deepEqual(issues({ discounts: [{ percent: '12.345' }] }), ['BR-KSA-DEC-01 discounts[0].percent']);
    assert.deepEqual(issues({ discounts: [{ amount: 1, vatCategory: 'X' as never }] }), ['BR-CL-18 discounts[0].vatCategory']);
    assert.deepEqual(issues({ discounts: [{ amount: 1, vatRate: -5 }] }), ['BR-KSA-DEC-02 discounts[0].vatRate']);
  });

  it('checks the reason and its code', () => {
    assert.deepEqual(issues({ charges: [{ amount: 1 } as never] }), ['BR-KSA-19 charges[0].reasonCode']);
    assert.deepEqual(issues(line({ charges: [{ amount: 1 } as never] })), ['BR-KSA-20 lines[0].charges[0].reasonCode']);
    assert.deepEqual(issues({ charges: [{ amount: 1, reasonCode: 'constructor' }] }), ['BR-KSA-CL-06 charges[0].reasonCode']);
    assert.deepEqual(issues({ discounts: [{ amount: 1, reasonCode: '96' }] }), ['BR-CL-19 discounts[0].reasonCode']);
    assert.deepEqual(issues({ discounts: [{ amount: 1, reason: 'x'.repeat(1001) }] }), ['BR-KSA-F-06-C35 discounts[0].reason']);
    assert.deepEqual(issues({ discounts: [{ amount: 1, reason: 'a\u0000' }] }), ['FAWTARA-XML-CHAR discounts[0].reason']);
    assert.equal(CHARGE_REASONS['DL'], 'Delivery');
    assert.equal(DISCOUNT_REASONS['95'], 'Discount');
  });
});

describe('rounding of percentages', () => {
  it('rounds half up, and leaves the percentage out where the formula of ZATCA gets another amount', () => {
    // 5% of 2.90 is 0.145. BR-KSA-EN16931-03 works with floating point numbers and gets 0.14.
    const half = line({ quantity: 1, unitPrice: '2.90', discounts: [{ percent: 5 }] });
    assert.equal(totals(half).lines[0]!.discounts, '0.15');
    assert.doesNotMatch(xml(half), /MultiplierFactorNumeric|BaseAmount/);
    // 5% of 1.10 is 0.055, and both get 0.06.
    const agrees = line({ quantity: 1, unitPrice: '1.10', discounts: [{ percent: 5 }] });
    assert.equal(totals(agrees).lines[0]!.discounts, '0.06');
    assert.match(xml(agrees), /<cbc:MultiplierFactorNumeric>5\.00</);
  });
});

describe('amounts of generated invoices', () => {
  // A small generator with a fixed seed, so that a failure can be repeated.
  let seed = 20261226;
  const random = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((seed / 0x80000000) * n);
  };
  const money = (max: number) => (random(max * 100) / 100).toFixed(2);
  const some = <T>(make: () => T): T[] => Array.from({ length: Math.max(0, random(4) - 1) }, make);
  const size = (max: number) => (random(2) ? { percent: ['5', '7.5', '10', '12.25', '15', '33.33'][random(6)]! } : { amount: money(max) });

  it('follow the calculation rules of ZATCA and EN 16931', () => {
    let built = 0;
    for (let i = 0; i < 1500; i++) {
      const lines = Array.from({ length: 1 + random(4) }, (): InvoiceLineInput => {
        const vat = [{}, {}, { vatRate: 5 }, { vatCategory: 'Z' as const, exemptionReasonCode: 'VATEX-SA-35' }][random(4)]!;
        const discounts = some(() => size(3));
        return { name: 'x', quantity: 1 + random(9), unitPrice: money(400), ...vat, discounts, charges: some(() => ({ ...size(9), reasonCode: 'PC' })) };
      });
      const selection = { vatCategory: lines[0]!.vatCategory ?? ('S' as const), vatRate: lines[0]!.vatRate ?? (lines[0]!.vatCategory ? 0 : 15) };
      const input = simplifiedInvoice({
        lines,
        discounts: some(() => ({ ...size(4), ...selection })),
        charges: some(() => ({ ...size(20), ...selection, reasonCode: 'DL' })),
      });
      const result = validateInvoice(input, { now: NOW });
      if (!result.valid) {
        // Only a price that is smaller than its discounts can go wrong here.
        assert.deepEqual([...new Set(result.issues.map((x) => x.code))], ['BR-KSA-F-04'], JSON.stringify(input));
        continue;
      }
      checkAmounts(buildInvoice(input, { now: NOW }).xml);
      built++;
    }
    assert.ok(built > 1200, `${built} invoices were built`);
  });
});
