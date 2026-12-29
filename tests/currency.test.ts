import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildInvoice, signInvoice } from '../src/invoice.js';
import { decodeQr } from '../src/qr.js';
import type { InvoiceInput, InvoiceLineInput } from '../src/types.js';
import { computeTotals, validateInvoice } from '../src/validate.js';
import { checkAmounts, hashInputFromXml, makeTestSigner, NOW, pick, simplifiedInvoice, standardInvoice } from './helpers.js';

const compact = (input: InvoiceInput) => buildInvoice(input, { now: NOW }).xml.replace(/>\s+</g, '><').trimEnd();
const issues = (input: InvoiceInput) => validateInvoice(input, { now: NOW }).issues.map((i) => `${i.code} ${i.field}`);
const warnings = (input: InvoiceInput) => validateInvoice(input, { now: NOW }).warnings.map((w) => `${w.code} ${w.field}`);
const inDollars = (overrides: Partial<InvoiceInput> = {}) => standardInvoice({ currency: 'USD', exchangeRate: '3.75', ...overrides });

// Example 3 of ZATCA's "Guideline for Tax Invoicing and Records under VAT Provisions".
const chemicals: InvoiceLineInput[] = [
  { name: 'Industrial chemicals', quantity: '1250', unitPrice: '40.00' },
  { name: 'Shipping and handling', quantity: 1, unitPrice: '1260.00' },
];

describe('invoices in another currency', () => {
  it("gives the amounts of ZATCA's example", () => {
    const totals = computeTotals(inDollars({ lines: chemicals }), { now: NOW });
    assert.deepEqual([totals.currency, totals.taxExclusive, totals.vat, totals.payable], ['USD', '51260.00', '7689.00', '58949.00']);
    assert.equal(totals.vatInSar, '28833.75');
  });

  it('states the exchange rate and the VAT total in riyals, and everything else in the currency of the invoice', () => {
    const xml = compact(inDollars({ lines: chemicals, discounts: [{ amount: 60 }] }));
    assert.ok(xml.includes('<cbc:DocumentCurrencyCode>USD</cbc:DocumentCurrencyCode><cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>'));
    assert.ok(
      xml.includes(
        '</cac:AllowanceCharge><cac:TaxExchangeRate><cbc:SourceCurrencyCode>USD</cbc:SourceCurrencyCode>' +
          '<cbc:TargetCurrencyCode>SAR</cbc:TargetCurrencyCode><cbc:CalculationRate>3.75</cbc:CalculationRate></cac:TaxExchangeRate>' +
          '<cac:TaxTotal><cbc:TaxAmount currencyID="SAR">28800.00</cbc:TaxAmount></cac:TaxTotal>' +
          '<cac:TaxTotal><cbc:TaxAmount currencyID="USD">7680.00</cbc:TaxAmount><cac:TaxSubtotal>',
      ),
    );
    assert.equal(xml.match(/currencyID="SAR"/g)!.length, 1);
    checkAmounts(buildInvoice(inDollars({ lines: chemicals, discounts: [{ amount: 60 }] }), { now: NOW }).xml);
  });

  it('has the amounts of the QR code in the currency of the invoice', () => {
    const signed = signInvoice(simplifiedInvoice({ currency: 'USD', exchangeRate: '3.75', lines: chemicals }), makeTestSigner(), { now: NOW });
    const qr = decodeQr(signed.qr);
    assert.deepEqual([qr.total, qr.vatTotal], ['58949.00', '7689.00']);
    assert.equal(signed.invoiceHash, createHash('sha256').update(hashInputFromXml(signed.xml), 'utf8').digest('base64'));
  });

  it('rounds the VAT in riyals half up, from the VAT total', () => {
    const vatInSar = (unitPrice: string, exchangeRate: string | number) =>
      computeTotals(inDollars({ exchangeRate, lines: [{ name: 'Service', quantity: 1, unitPrice }] }), { now: NOW }).vatInSar;
    assert.equal(vatInSar('0.20', '3.75'), '0.11'); // 0.03 × 3.75 = 0.1125
    assert.equal(vatInSar('0.40', '3.75'), '0.23'); // 0.06 × 3.75 = 0.225
    assert.equal(vatInSar('100.00', '0.0000000001'), '0.00');
    assert.equal(vatInSar('1000000.00', '0.0253678912'), '3805.18');
    assert.equal(vatInSar('100.00', 3.75), '56.25');
    // Two lines of 0.03: the VAT in riyals is that of 0.06, not twice that of 0.03.
    const lines = [1, 2].map(() => ({ name: 'Service', quantity: 1, unitPrice: '0.20' }));
    assert.equal(computeTotals(inDollars({ lines }), { now: NOW }).vatInSar, '0.23');
  });

  it('writes the exchange rate without useless zeros', () => {
    const rate = (exchangeRate: string) => pick(compact(inDollars({ exchangeRate })), /<cbc:CalculationRate>([^<]*)</);
    assert.deepEqual(['3.7500', '4', '10.0', '0.0000000001'].map(rate), ['3.75', '4', '10', '0.0000000001']);
  });

  it('deducts prepayments in the currency of the invoice', () => {
    const input = inDollars({
      lines: chemicals,
      prepayments: [{ number: 'ADV-0001', issueDate: '2026-12-01', issueTime: '09:30:00', taxableAmount: '1000.00' }],
    });
    const totals = computeTotals(input, { now: NOW });
    assert.deepEqual([totals.prepaid, totals.payable, totals.vatInSar], ['1150.00', '57799.00', '28833.75']);
    assert.match(compact(input), /<cbc:TaxableAmount currencyID="USD">1000\.00</);
    checkAmounts(buildInvoice(input, { now: NOW }).xml);
  });

  it('works for exports without VAT, notes and prepayment invoices', () => {
    const { vatNumber: _vatNumber, ...buyer } = standardInvoice().buyer!;
    const exported = inDollars({
      transaction: { export: true },
      buyer: { ...buyer, id: { scheme: 'OTH', value: 'US1234' } },
      lines: [{ name: 'Printing equipment', quantity: 1, unitPrice: '15000.00', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-32' }],
    });
    const note = inDollars({ type: 'credit-note', billingReference: 'STD-0001', noteReason: 'Return' });
    for (const input of [exported, note, inDollars({ type: 'prepayment' })]) {
      assert.deepEqual([issues(input), warnings(input)], [[], []]);
      checkAmounts(buildInvoice(input, { now: NOW }).xml);
    }
    assert.equal(computeTotals(exported, { now: NOW }).vatInSar, '0.00');
  });

  it('needs a known currency and its exchange rate', () => {
    // ZATCA's list does not have MRU yet.
    for (const currency of ['usd', 'XXX', 'XAU', 'MRU', 'DOLLAR', '', 5 as never, null as never]) {
      assert.deepEqual(issues(inDollars({ currency })), ['BR-CL-04 currency'], String(currency));
    }
    assert.deepEqual(issues(inDollars({ exchangeRate: undefined })), ['BR-53 exchangeRate']);
    for (const exchangeRate of ['0', 0, '-3.75', '3,75', '1e-7', '0.00000000001', 'abc', '', null as never]) {
      assert.deepEqual(issues(inDollars({ exchangeRate })), ['FAWTARA-EXCHANGE-RATE exchangeRate'], String(exchangeRate));
    }
  });

  it('warns when the VAT is the same in both currencies, as after a rate of 1', () => {
    assert.deepEqual(warnings(inDollars({ exchangeRate: 1 })), ['BR-KSA-97 exchangeRate']);
    assert.deepEqual(warnings(inDollars()), []);
    const free = [{ name: 'Medicine', quantity: 1, unitPrice: '80.00', vatCategory: 'Z' as const, exemptionReasonCode: 'VATEX-SA-35' }];
    assert.deepEqual(warnings(inDollars({ exchangeRate: 1, lines: free })), []);
    // The VAT total of an invoice with issues can be wrong.
    assert.deepEqual(warnings(inDollars({ exchangeRate: 1, number: '' })), []);
  });
});

describe('invoices in riyals', () => {
  it('are the same with and without the currency, and have no exchange rate', () => {
    const xml = compact(standardInvoice());
    assert.equal(compact(standardInvoice({ currency: 'SAR' })), xml);
    assert.equal(compact(standardInvoice({ currency: 'SAR', exchangeRate: '1.00' })), xml);
    assert.doesNotMatch(xml, /TaxExchangeRate/);
    assert.deepEqual(issues(standardInvoice({ exchangeRate: '3.75' })), ['FAWTARA-EXCHANGE-RATE exchangeRate']);
    assert.deepEqual(issues(standardInvoice({ exchangeRate: 'abc' })), ['FAWTARA-EXCHANGE-RATE exchangeRate']);
  });

  it('have the same VAT in both totals', () => {
    const totals = computeTotals(standardInvoice(), { now: NOW });
    assert.deepEqual([totals.currency, totals.vatInSar], ['SAR', totals.vat]);
  });
});
