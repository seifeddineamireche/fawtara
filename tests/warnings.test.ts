import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseCertificate } from '../src/certificate.js';
import { buildInvoice, signInvoice } from '../src/invoice.js';
import type { Address, BuyerIdScheme, InvoiceInput, SellerIdScheme } from '../src/types.js';
import { computeTotals, validateInvoice } from '../src/validate.js';
import { makeTestSigner, seller, simplifiedInvoice, standardInvoice } from './helpers.js';

/** Two hours after the issue time of the invoices from the helpers. */
const NOW = new Date('2026-12-20T09:15:00Z');

/** The warnings of an invoice that must have no issues. */
function warnings(input: InvoiceInput, now = NOW): string[] {
  const result = validateInvoice(input, { now });
  assert.deepEqual(result.issues, []);
  assert.equal(result.valid, true);
  return result.warnings.map((w) => `${w.code} ${w.field}`);
}
const sellerId = (scheme: SellerIdScheme, value: string) => warnings(simplifiedInvoice({ seller: { ...seller, id: { scheme, value } } }));
const buyerId = (scheme: BuyerIdScheme, value: string) => warnings(simplifiedInvoice({ buyer: { id: { scheme, value } } }));

describe('warnings', () => {
  it('are empty for complete invoices', () => {
    assert.deepEqual(warnings(simplifiedInvoice()), []);
    assert.deepEqual(warnings(standardInvoice()), []);
  });

  it('point out VAT numbers with a wrong check digit', () => {
    const sellerVat = (vatNumber: string) => warnings(simplifiedInvoice({ seller: { ...seller, vatNumber } }));
    const digits = [...seller.vatNumber];
    // Every other digit in the first ten places, and two neighbours that changed places.
    for (let i = 1; i < 10; i++) {
      for (let digit = 0; digit < 10; digit++) {
        const typed = digits.map((d, at) => (at === i ? digit : d)).join('');
        assert.deepEqual(sellerVat(typed), typed === seller.vatNumber ? [] : ['FAWTARA-VAT-NUMBER seller.vatNumber'], typed);
      }
    }
    assert.deepEqual(sellerVat('312354678600003'), ['FAWTARA-VAT-NUMBER seller.vatNumber']);
    // The check digit is 0 when the calculation gives 0 or 10.
    assert.deepEqual([sellerVat('300000200000003'), sellerVat('300000300000003')], [[], []]);
    const buyer = { ...standardInvoice().buyer!, vatNumber: '300000000000003' };
    assert.deepEqual(warnings(standardInvoice({ buyer })), ['FAWTARA-VAT-NUMBER buyer.vatNumber']);
  });

  it('point out TINs with a wrong check digit', () => {
    assert.deepEqual(buyerId('TIN', '3010010009'), []);
    assert.deepEqual(buyerId('TIN', '3100010009'), ['FAWTARA-VAT-NUMBER buyer.id.value']);
    // One warning is enough for a number that is made up or has the wrong format.
    assert.deepEqual(buyerId('TIN', '3123456789'), ['BR-KSA-F-13 buyer.id.value']);
    assert.deepEqual(buyerId('TIN', '4100010009'), ['BR-KSA-F-07 buyer.id.value']);
    // The same digits as a commercial registration number have no check digit.
    assert.deepEqual(buyerId('CRN', '3100010009'), []);
  });

  it("accept the VAT numbers of ZATCA's samples", () => {
    const buyer = { ...standardInvoice().buyer!, vatNumber: '399999999800003' };
    assert.deepEqual(warnings(standardInvoice({ seller: { ...seller, vatNumber: '399999999900003' }, buyer })), []);
  });

  it('leave out VAT numbers that are refused or empty', () => {
    const result = validateInvoice(simplifiedInvoice({ seller: { ...seller, vatNumber: '31234567' } }), { now: NOW });
    assert.deepEqual([result.issues.map((i) => i.code), result.warnings], [['BR-KSA-40'], []]);
    assert.deepEqual(warnings(simplifiedInvoice({ buyer: { vatNumber: '' } })), []);
  });

  it('check the format of identification numbers', () => {
    assert.deepEqual(sellerId('CRN', '101001000'), ['BR-KSA-F-08 seller.id.value']);
    assert.deepEqual(sellerId('CRN', '101001000A'), ['BR-KSA-F-08 seller.id.value']);
    assert.deepEqual(sellerId('700', '1010010000'), ['BR-KSA-F-09 seller.id.value']);
    assert.deepEqual(sellerId('700', '7010010000'), []);
    const formats = { TIN: '3', NAT: '1', IQA: '2', '700': '7' } as const;
    const rules = { TIN: 'BR-KSA-F-07', NAT: 'BR-KSA-F-10', IQA: 'BR-KSA-F-11', '700': 'BR-KSA-F-09' } as const;
    for (const scheme of ['TIN', 'NAT', 'IQA', '700'] as const) {
      assert.deepEqual(buyerId(scheme, scheme === 'TIN' ? '3010010009' : `${formats[scheme]}010010000`), []);
      assert.deepEqual(buyerId(scheme, '9010010000'), [`${rules[scheme]} buyer.id.value`]);
      assert.deepEqual(buyerId(scheme, `${formats[scheme]}01001000`), [`${rules[scheme]} buyer.id.value`]);
      assert.deepEqual(buyerId(scheme, `${formats[scheme]}0100100000`), [`${rules[scheme]} buyer.id.value`]);
    }
    // Any letters and digits are fine for the others.
    assert.deepEqual(buyerId('GCC', 'AB12'), []);
    assert.deepEqual(buyerId('PAS', 'A1234567'), []);
  });

  it('notice made up identification numbers', () => {
    const madeUp = ['01234567', '12345678', '23456789', '76543210', '87654321', '98765432', '00000000', '99999999'];
    for (const value of madeUp) {
      assert.deepEqual(sellerId('CRN', `5${value}5`), ['BR-KSA-F-13 seller.id.value'], value);
    }
    assert.deepEqual(sellerId('CRN', '1234567123'), []);
    assert.deepEqual(sellerId('OTH', 'A12345678'), []);
    assert.deepEqual(buyerId('OTH', '12345678'), ['BR-KSA-F-13 buyer.id.value']);
    assert.deepEqual(buyerId('NAT', '1111111111'), ['BR-KSA-F-13 buyer.id.value']);
    assert.deepEqual(buyerId('TIN', '12345678'), ['BR-KSA-F-07 buyer.id.value', 'BR-KSA-F-13 buyer.id.value']);
  });

  it('notice simplified invoices that are older than 24 hours', () => {
    const issued = { issueDate: '2026-12-20', issueTime: '10:15:00' };
    // 10:15 in Riyadh is 07:15 UTC.
    assert.deepEqual(warnings(simplifiedInvoice(issued), new Date('2026-12-21T07:15:00Z')), []);
    assert.deepEqual(warnings(simplifiedInvoice(issued), new Date('2026-12-21T07:15:01Z')), ['BR-KSA-98 issueDate']);
    assert.deepEqual(warnings(standardInvoice(issued), new Date('2027-01-21T07:15:01Z')), []);
  });

  it('check the length of texts', () => {
    const long = (n: number) => 'س'.repeat(n);
    const line = { name: 'قلم', quantity: 1, unitPrice: 1 };
    const named = (name: string) => warnings(simplifiedInvoice({ lines: [line, { ...line, name }] }));
    assert.deepEqual(named('خس'), ['BR-KSA-F-06-C19 lines[1].name']);
    assert.deepEqual(named(' خس '), ['BR-KSA-F-06-C19 lines[1].name']);
    assert.deepEqual(named(long(1000)), []);
    assert.deepEqual(named(long(1001)), ['BR-KSA-F-06-C19 lines[1].name']);
    // One character for ZATCA, but two for JavaScript.
    assert.deepEqual(named('🍎🍎'), ['BR-KSA-F-06-C19 lines[1].name']);
    assert.deepEqual(named('🍎'.repeat(1000)), []);

    assert.deepEqual(warnings(simplifiedInvoice({ number: 'A'.repeat(127), note: long(1000) })), []);
    assert.deepEqual(warnings(simplifiedInvoice({ number: 'A'.repeat(128), note: long(1001) })), ['BR-KSA-F-06-C1 number', 'BR-KSA-F-06-C2 note']);
    const note = { type: 'credit-note', billingReference: 'A-1', noteReason: long(1001), paymentMeansCode: '10' } as const;
    assert.deepEqual(warnings(simplifiedInvoice(note)), ['BR-KSA-F-06-C13 noteReason']);
    // The reason is not written in an invoice.
    assert.deepEqual(warnings(simplifiedInvoice({ noteReason: long(1001) })), []);

    const reason = long(1001);
    const lines = [{ ...line, discounts: [{ amount: '0.10', reason }], charges: [{ amount: 1, reasonCode: 'PC', reason }] }];
    assert.deepEqual(warnings(simplifiedInvoice({ lines, discounts: [{ amount: 1, reason }], charges: [{ amount: 1 }, { amount: 1, reason }].map((c) => ({ ...c, reasonCode: 'DL' })) })), [
      'BR-KSA-F-06-C35 discounts[0].reason',
      'BR-KSA-F-06-C33 charges[1].reason',
      'BR-KSA-F-06-C36 lines[0].discounts[0].reason',
      'BR-KSA-F-06-C34 lines[0].charges[0].reason',
    ]);
    const outOfScope = { ...line, vatCategory: 'O', exemptionReasonCode: 'VATEX-SA-OOS', exemptionReason: reason } as const;
    assert.deepEqual(warnings(simplifiedInvoice({ lines: [outOfScope] })), ['BR-KSA-F-06-C16 lines[0].exemptionReason']);
  });

  it('check the length of addresses', () => {
    const texts = (n: number): Partial<Address> => ({
      street: 'ش'.repeat(873 + n),
      additionalStreet: 'ش'.repeat(n),
      city: 'ش'.repeat(n),
      region: 'ش'.repeat(n),
      district: 'ش'.repeat(n),
    });
    const withTexts = (n: number, make: typeof standardInvoice): InvoiceInput => {
      const buyer = standardInvoice().buyer!;
      return make({
        seller: { ...seller, address: { ...seller.address, ...texts(n) } },
        buyer: { ...buyer, name: 'ش'.repeat(873 + n), address: { ...buyer.address!, ...texts(n) } },
      });
    };
    const codes = (n: number, make: typeof standardInvoice) => warnings(withTexts(n, make)).map((w) => w.replace(/^BR-KSA-F-06-C(\d+) .*$/, '$1'));
    assert.deepEqual(codes(127, standardInvoice), []);
    assert.deepEqual(codes(128, standardInvoice), ['4', '6', '7', '8', '12', '23', '11', '26', '27', '9', '29']);
    assert.deepEqual(codes(128, simplifiedInvoice), ['4', '6', '7', '8', '32', '24', '11', '26', '27', '9']);
    // ZATCA checks the districts only when the buyer has an address in Saudi Arabia.
    const { buyer, ...rest } = withTexts(128, standardInvoice);
    const abroad = { ...buyer!, address: { ...buyer!.address!, countryCode: 'AE' } };
    assert.equal(warnings({ ...rest, buyer: abroad }).some((w) => w.includes('district')), false);
    assert.equal(warnings(simplifiedInvoice({ seller: rest.seller })).some((w) => w.includes('district')), false);
  });

  it('do not repeat a field that has an issue', () => {
    const result = validateInvoice(simplifiedInvoice({ seller: { ...seller, id: { scheme: 'CRN', value: '10-10' } } }), { now: NOW });
    assert.deepEqual([result.valid, result.issues.map((i) => i.code), result.warnings], [false, ['BR-KSA-08'], []]);
    const noName = validateInvoice(simplifiedInvoice({ lines: [{ name: '', quantity: 1, unitPrice: 1 }] }), { now: NOW });
    assert.deepEqual([noName.issues.map((i) => i.code), noName.warnings], [['BR-25'], []]);
    // Other fields still get theirs.
    const both = validateInvoice(simplifiedInvoice({ number: '', lines: [{ name: 'خس', quantity: 1, unitPrice: 1 }] }), { now: NOW });
    assert.deepEqual([both.issues.map((i) => i.code), both.warnings.map((i) => i.code)], [['BR-02'], ['BR-KSA-F-06-C19']]);
  });

  it('do not stop an invoice, and come with it', () => {
    const input = simplifiedInvoice({ lines: [{ name: 'خس', quantity: 1, unitPrice: 1 }] });
    assert.equal(computeTotals(input, { now: NOW }).payable, '1.15');
    const expected = validateInvoice(input, { now: NOW }).warnings;
    assert.equal(expected.length, 1);
    assert.deepEqual(buildInvoice(input, { now: NOW }).warnings, expected);
    assert.deepEqual(signInvoice(input, makeTestSigner(), { now: NOW }).warnings, expected);
  });

  it('survive input of the wrong type', () => {
    for (const input of [
      { ...simplifiedInvoice(), seller: 'x', buyer: 5, lines: 'x', discounts: {}, number: 7 },
      { ...simplifiedInvoice(), seller: { id: 'x', address: 'x' }, buyer: { id: null, address: 'x' }, discounts: [null] },
      { ...simplifiedInvoice(), seller: null, buyer: null, issueDate: 5, issueTime: null },
      null,
    ]) {
      assert.equal(validateInvoice(input as never, { now: NOW }).valid, false);
    }
  });
});

describe('warnings about the certificate', () => {
  const other = '399999999900003';
  const signed = (input: InvoiceInput, userId?: string) =>
    signInvoice(input, makeTestSigner(userId), { now: NOW }).warnings.map((w) => `${w.code} ${w.field}`);
  const wrong = ['FAWTARA-CERTIFICATE-VAT seller.vatNumber'];

  it('point out a certificate of another VAT number', () => {
    assert.deepEqual(signed(simplifiedInvoice(), seller.vatNumber), []);
    assert.deepEqual(signed(simplifiedInvoice(), other), wrong);
    const { warnings: found } = signInvoice(simplifiedInvoice(), makeTestSigner(other), { now: NOW });
    assert.match(found[0]!.message, /for the VAT number 399999999900003\./);
    // The invoice is signed all the same, and the other warnings stay.
    const late = signInvoice(simplifiedInvoice(), makeTestSigner(other), { now: new Date('2026-12-25T09:15:00Z') });
    assert.deepEqual(late.warnings.map((w) => w.code), ['BR-KSA-98', 'FAWTARA-CERTIFICATE-VAT']);
    assert.match(late.xml, /<ds:SignatureValue>/);
  });

  it('accept the certificate of the buyer in self-billed invoices only', () => {
    const buyer = { ...standardInvoice().buyer!, vatNumber: other };
    const selfBilled = standardInvoice({ buyer, transaction: { selfBilled: true } });
    assert.deepEqual(signed(selfBilled, other), []);
    assert.deepEqual(signed(selfBilled, seller.vatNumber), []);
    assert.deepEqual(signed(selfBilled, '300000200000003'), wrong);
    assert.deepEqual(signed(standardInvoice({ buyer }), other), wrong);
    assert.deepEqual(signed(standardInvoice({ buyer, transaction: { thirdParty: true } }), other), wrong);
  });

  it('are left out when the certificate has no VAT number', () => {
    assert.deepEqual(signed(simplifiedInvoice()), []);
    assert.deepEqual(signed(simplifiedInvoice(), 'POS-001'), []);
    const buyer = { ...standardInvoice().buyer!, vatNumber: other };
    assert.deepEqual(signed(standardInvoice({ buyer, transaction: { selfBilled: true } })), []);
    assert.equal('vatNumber' in parseCertificate(makeTestSigner().certificate), false);
    assert.equal(parseCertificate(makeTestSigner(other).certificate).vatNumber, other);
  });
});
