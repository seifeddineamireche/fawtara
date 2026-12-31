import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EXEMPTION_REASONS } from '../src/codes.js';
import { signInvoice } from '../src/invoice.js';
import { invoiceHtml, readQr, type PrintOptions } from '../src/print.js';
import { encodeQr } from '../src/qr.js';
import { qrSvg } from '../src/qr-code.js';
import type { InvoiceInput, InvoiceLineInput } from '../src/types.js';
import { InvoiceValidationError } from '../src/validate.js';
import { makeTestSigner, NOW, simplifiedInvoice, standardInvoice } from './helpers.js';

const signer = makeTestSigner();
const qrOf = (input: InvoiceInput) => signInvoice(input, signer, { now: NOW }).qr;
const html = (input: InvoiceInput, options: Partial<PrintOptions> = {}) => invoiceHtml(input, { qr: qrOf(input), now: NOW, ...options });

/** The text that a reader sees, one line for each row, cell or paragraph. */
function visible(page: string): string {
  const body = page.slice(page.indexOf('<body'));
  return body
    .replace(/<svg.*?<\/svg>/gs, '')
    .replace(/<\/?(?:bdi|span|b)\b[^>]*>/g, '')
    .replace(/<[^>]*>/g, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n\s*/g, '\n');
}
const lines = (page: string) => visible(page).split('\n');
/** The value next to a label. */
const valueOf = (page: string, label: string) => {
  const all = lines(page);
  const i = all.findIndex((line) => line.startsWith(label));
  assert.notEqual(i, -1, `"${label}" is not on the page:\n${all.join('\n')}`);
  return all[i + 1];
};
const refuses = (input: InvoiceInput, qr: string, message: RegExp) =>
  assert.throws(
    () => invoiceHtml(input, { qr, now: NOW }),
    (error) => error instanceof InvoiceValidationError && error.issues[0]!.code === 'FAWTARA-QR' && message.test(error.message),
  );

const medicine: InvoiceLineInput = { name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' };
const discounted = standardInvoice({
  lines: [
    { name: 'حاسوب محمول', quantity: 1, unitPrice: '3500.00', discounts: [{ percent: 10 }] },
    { name: 'وقود', quantity: '12.5', unitPrice: '2.18', charges: [{ amount: '4.00', reasonCode: 'PC' }] },
  ],
  discounts: [{ amount: '50.00' }],
  charges: [{ amount: '25.00', reasonCode: 'DL' }],
});

// The fields with "Required" in the column "Visibility on Invoice" of Annex 2 of the e-invoicing resolution.
describe('a printed tax invoice', () => {
  for (const format of ['a4', 'receipt'] as const) {
    it(`shows what Annex 2 asks for (${format})`, () => {
      const page = html(discounted, { format });
      const text = visible(page);
      assert.match(page, /<h1>فاتورة ضريبية <span class="en" lang="en" dir="ltr">Tax Invoice<\/span><\/h1>/); // 1.1
      assert.equal(valueOf(page, 'الرقم التسلسلي'), 'STD-0001'); // 2.1
      assert.ok(page.includes(qrSvg(qrOf(discounted)).slice(0, 90))); // 2.4
      assert.equal(valueOf(page, 'تاريخ الإصدار'), '2026-12-20 10:15:00'); // 3.1
      assert.equal(valueOf(page, 'تاريخ التوريد'), '2026-12-20'); // 3.3
      assert.ok(text.includes('مؤسسة فوترة التجريبية\n2322 طريق الملك فهد، العليا، الرياض 12211 - 8228، المملكة العربية السعودية')); // 4.1, 4.2
      assert.ok(text.includes('رقم تسجيل ضريبة القيمة المضافة VAT number\n312345678600003')); // 4.3
      assert.equal(valueOf(page, 'السجل التجاري'), '1010010000'); // 4.4
      assert.ok(text.includes('شركة المشتري المحدودة\n1111 شارع التحلية، الروضة، جدة 23435 - 2222، مكة المكرمة، المملكة')); // 5.1, 5.2
      assert.ok(text.includes('رقم تسجيل ضريبة القيمة المضافة VAT number\n300000000200003')); // 5.3
      if (format === 'a4') {
        // 7.1, 7.4, 7.3, 7.6, 7.12, 7.7, 7.8, 7.10 and 7.11
        assert.ok(text.includes('حاسوب محمول\n1\n3,500.00\n350.00\n0.00\n3,150.00\n15%\n472.50\n3,622.50\n'));
        assert.ok(text.includes('وقود\n12.5\n2.18\n0.00\n4.00\n31.25\n15%\n4.69\n35.94\n'));
      } else {
        const [net, vat] = ['المبلغ (غير شامل ضريبة القيمة المضافة) Amount (excl. VAT)', 'مبلغ ضريبة القيمة المضافة VAT amount (15%)'];
        assert.ok(text.includes(`حاسوب محمول\n1 × 3,500.00\n3,622.50\nالخصم Discount\n350.00\n${net}\n3,150.00\n${vat}\n472.50\n`));
        assert.ok(text.includes(`وقود\n12.5 × 2.18\n35.94\nالرسوم الإضافية Charges\n4.00\n${net}\n31.25\n${vat}\n4.69\n`));
      }
      const totals = text.slice(text.indexOf('مجموع البنود'));
      assert.equal(valueOf(page, 'مجموع البنود'), '3,181.25 SAR');
      assert.ok(totals.includes('الخصم Discount\n-50.00 SAR\n')); // 8.2
      assert.ok(totals.includes('الرسوم الإضافية Charges\n25.00 SAR\n')); // 8.6
      assert.equal(valueOf(page, 'المبلغ الخاضع للضريبة (15%)'), '3,156.25 SAR'); // 8.3
      assert.equal(valueOf(page, 'إجمالي ضريبة القيمة المضافة'), '473.44 SAR'); // 8.4
      assert.equal(valueOf(page, 'الإجمالي (شامل ضريبة القيمة المضافة)'), '3,629.69 SAR'); // 8.5
      assert.ok(totals.includes('المبلغ يشمل ضريبة القيمة المضافة Amount includes VAT')); // 8.5
      assert.ok(!text.includes('المبلغ المستحق للدفع') && !text.includes('المعاملة الضريبية'));
    });

    it(`shows prepayments and what is left to pay (${format})`, () => {
      const page = html(
        standardInvoice({
          lines: [{ name: 'خدمة استشارية', quantity: 10, unitPrice: '250.00' }],
          prepayments: [
            { number: 'ADV-0001', issueDate: '2026-12-01', issueTime: '09:30:00', taxableAmount: '1000.00' },
            { number: 'ADV-0002', issueDate: '2026-12-02', issueTime: '09:30:00', taxableAmount: '40', vatCategory: 'E', exemptionReasonCode: 'VATEX-SA-29' },
          ],
        }),
        { format },
      );
      const rows = lines(page).filter((line) => !/[\u0600-\u06ff]/.test(line) || line.startsWith('معفاة'));
      const at = rows.indexOf('ADV-0001');
      // 7.13, 7.14 and 7.15
      assert.deepEqual(rows.slice(at, at + 12), [
        ...['ADV-0001', '2026-12-01', '1,000.00', '15%', '150.00', '1,150.00'],
        ...['ADV-0002', '2026-12-02', '40.00', 'معفاة Exempt', '0.00', '40.00'],
      ]);
      assert.equal(valueOf(page, 'الدفعات المسبقة (شامل'), '-1,190.00 SAR'); // 8.7
      assert.equal(valueOf(page, 'المبلغ المستحق للدفع'), '1,685.00 SAR'); // 8.9
      // The exempt group is there for the prepayment only, so there is no exempt supply to explain.
      assert.ok(!visible(page).includes('التوريدات المعفاة'));
    });
  }

  it('has a column for discounts and charges only when a line has one', () => {
    const headings = (input: InvoiceInput) => [...html(input).matchAll(/<th scope="col">.*?lang="en" dir="ltr">([^<]*)</g)].map((m) => m[1]);
    const [first, last] = [['Description', 'Quantity', 'Unit price'], ['Amount (excl. VAT)', 'VAT rate', 'VAT amount', 'Amount (incl. VAT)']];
    assert.deepEqual(headings(standardInvoice()), [...first, ...last]);
    assert.deepEqual(headings(discounted), [...first, 'Discount', 'Charges', ...last]);
    assert.deepEqual(headings(standardInvoice({ lines: [discounted.lines[0]!] })), [...first, 'Discount', ...last]);
    assert.deepEqual(headings(standardInvoice({ lines: [discounted.lines[1]!] })), [...first, 'Charges', ...last]);
  });

  it('leaves out what an ordinary invoice does not have', () => {
    const labels = [...html(standardInvoice()).matchAll(/<th scope="row">([^<]*?) </g)].map((m) => m[1]);
    assert.deepEqual(labels, [
      ...['الرقم التسلسلي', 'تاريخ الإصدار', 'تاريخ التوريد', 'طريقة الدفع'],
      ...['رقم تسجيل ضريبة القيمة المضافة', 'السجل التجاري', 'رقم تسجيل ضريبة القيمة المضافة'],
      ...['المبلغ الخاضع للضريبة (15%)', 'إجمالي ضريبة القيمة المضافة', 'الإجمالي (شامل ضريبة القيمة المضافة)'],
    ]);
    assert.ok(!html(standardInvoice()).includes('class="mark"'));
  });

  it('states the VAT total in riyals too, and the exchange rate', () => {
    const page = html(standardInvoice({ currency: 'USD', exchangeRate: '3.75', lines: [{ name: 'مواد', quantity: 1250, unitPrice: '40.00' }] }));
    assert.equal(valueOf(page, 'سعر الصرف'), '1 USD = 3.75 SAR');
    assert.ok(visible(page).includes('Total VAT\n7,500.00 USD\nإجمالي ضريبة القيمة المضافة Total VAT\n28,125.00 SAR\n'));
    assert.equal(valueOf(page, 'الإجمالي (شامل'), '57,500.00 USD');
  });

  it('explains why a supply is not taxed at the standard rate', () => {
    const page = html(standardInvoice({ lines: [medicine, { name: 'خدمة', quantity: 1, unitPrice: '100', vatRate: 5 }] }));
    const text = visible(page);
    assert.ok(text.includes('المعاملة الضريبية المنطبقة على التوريد Tax treatment applied to the supply\nالأدوية والمعدات الطبية Medicines and medical equipment\n')); // 11.1
    assert.ok(text.includes('طبقت نسبة 5% بدلًا من النسبة الأساسية 15%'));
    assert.equal(valueOf(page, 'التوريدات الخاضعة لنسبة الصفر'), '49.00 SAR');
    assert.equal(valueOf(page, 'المبلغ الخاضع للضريبة (5%)'), '100.00 SAR');
    assert.equal(valueOf(page, 'الإجمالي (غير شامل'), '149.00 SAR');
    const outOfScope = { name: 'تعويض', quantity: 1, unitPrice: '80', vatCategory: 'O', exemptionReasonCode: 'VATEX-SA-OOS', exemptionReason: 'تعويض عن ضرر' } as const;
    const other = visible(html(standardInvoice({ lines: [outOfScope] })));
    assert.ok(other.includes('\nغير خاضعة Not subject\n') && other.includes('\nتعويض عن ضرر\n'));
  });

  it('has the Arabic text of every reason that has an official one', () => {
    for (const [code, reason] of Object.entries(EXEMPTION_REASONS)) {
      assert.equal(Boolean(reason.arabicText), code !== 'VATEX-SA-OOS', code);
      if (reason.arabicText) assert.match(reason.arabicText, /^[\u0600-\u06ff، ]+$/);
    }
  });

  it('marks self-billed invoices and prepayment invoices', () => {
    assert.ok(visible(html(standardInvoice({ transaction: { selfBilled: true } }))).includes('Self-billed Invoice')); // 1.2
    const text = visible(html(standardInvoice({ type: 'prepayment' })));
    assert.ok(text.includes('فاتورة ضريبية Tax Invoice\nدفعة مسبقة Prepayment\n'));
  });

  it('shows the other identification and the country of a foreign buyer', () => {
    const buyer = {
      name: 'Beispiel GmbH',
      id: { scheme: 'OTH', value: 'DE123456789' },
      address: { street: 'Musterstrasse 1', city: 'Berlin', postalCode: '10115', countryCode: 'DE' },
    } as const;
    const exempt = [{ ...medicine, exemptionReasonCode: 'VATEX-SA-32' }];
    const page = html(standardInvoice({ transaction: { export: true }, buyer, lines: exempt }));
    assert.ok(visible(page).includes('Beispiel GmbH\nMusterstrasse 1, Berlin 10115\nألمانيا Germany\n'));
    assert.equal(valueOf(page, 'معرف آخر'), 'DE123456789'); // 5.4
  });
});

describe('a printed simplified invoice', () => {
  it('is a receipt that shows what Annex 2 asks for', () => {
    const page = html(simplifiedInvoice());
    const text = visible(page);
    assert.match(page, /<body class="receipt">/);
    assert.ok(text.includes('فاتورة ضريبية مبسطة Simplified Tax Invoice'));
    assert.ok(text.includes('المبلغ (شامل ضريبة القيمة المضافة) Amount (incl. VAT)\nحاسوب محمول\n1 × 3,500.00\n4,025.00\nفأرة لاسلكية\n3 × 45.50\n156.98\n'));
    assert.equal(valueOf(page, 'إجمالي ضريبة القيمة المضافة'), '545.48 SAR');
    assert.equal(valueOf(page, 'الإجمالي (شامل'), '4,181.98 SAR');
    assert.ok(!text.includes('العميل'));
  });

  it('shows the buyer when there is one, and the period of a summary invoice', () => {
    const buyer = { name: 'سارة', id: { scheme: 'NAT', value: '1000000008' } } as const;
    const page = html(simplifiedInvoice({ buyer, transaction: { summary: true }, supplyDate: '2026-12-01', supplyEndDate: '2026-12-20' }));
    assert.ok(visible(page).includes('العميل Buyer\nسارة\nرقم الهوية الوطنية National ID\n1000000008\n'));
    assert.equal(valueOf(page, 'فترة التوريد'), '2026-12-01 – 2026-12-20');
  });

  it('shows the original invoice and the reason on notes', () => {
    for (const [type, title] of [['credit-note', 'إشعار دائن Credit Note'], ['debit-note', 'إشعار مدين Debit Note']] as const) {
      const page = html(simplifiedInvoice({ type, billingReference: 'SME-0001', noteReason: 'إرجاع', paymentMeansCode: '10' }));
      assert.ok(visible(page).includes(title));
      assert.equal(valueOf(page, 'رقم الفاتورة الأصلية'), 'SME-0001'); // 13.1
      assert.equal(valueOf(page, 'سبب الإصدار'), 'إرجاع'); // 13.2
      assert.equal(valueOf(page, 'طريقة الدفع'), 'نقدًا Cash');
    }
  });
});

describe('invoiceHtml', () => {
  it('needs no counter and no previous hash', () => {
    const { icv, pih, ...input } = simplifiedInvoice();
    const qr = qrOf({ ...input, icv, pih });
    assert.equal(invoiceHtml(input, { qr, now: NOW }), invoiceHtml({ ...input, icv, pih }, { qr, now: NOW }));
  });

  it('can be in Arabic only', () => {
    const page = html(standardInvoice(), { language: 'ar' });
    assert.ok(!page.includes('class="en"') && !page.includes('Tax Invoice'));
    assert.match(page, /^<!DOCTYPE html>\n<html lang="ar" dir="rtl">/);
    assert.ok(visible(page).includes('فاتورة ضريبية\n'));
  });

  it('cannot be broken by the texts of an invoice', () => {
    const attack = `<script>alert("1")</script> & 'x'`;
    const page = html(
      standardInvoice({
        number: attack,
        note: `${attack}\nسطر ثان`,
        seller: { ...standardInvoice().seller, name: attack },
        lines: [{ name: attack, quantity: 1, unitPrice: '10' }],
      }),
      { logo: `" onerror="alert(1)` },
    );
    assert.ok(!page.includes('<script') && !page.includes(' onerror="'));
    assert.equal(visible(page).split(attack).length - 1, 4);
    assert.match(page, /<title>فاتورة ضريبية &lt;script&gt;/);
    assert.match(page, /<img class="logo" src="&quot; onerror=&quot;alert\(1\)" alt="">/);
  });

  it('uses no other file', () => {
    for (const page of [html(standardInvoice()), html(simplifiedInvoice())]) {
      assert.ok(!/<(?:script|link|img|iframe)\b|url\(|@import/.test(page));
      assert.deepEqual([...page.matchAll(/https?:[^"]*/g)].map(String), ['http://www.w3.org/2000/svg']);
    }
  });

  it('refuses an invoice that is not valid, and an unknown format or language', () => {
    const qr = qrOf(simplifiedInvoice());
    assert.throws(() => invoiceHtml(simplifiedInvoice({ lines: [] }), { qr, now: NOW }), InvoiceValidationError);
    assert.throws(() => html(simplifiedInvoice(), { format: 'a5' as 'a4' }), /"a4" or "receipt"/);
    assert.throws(() => html(simplifiedInvoice(), { language: 'en' as 'ar' }), /"ar-en" or "ar"/);
  });

  it('refuses the QR code of another invoice', () => {
    const input = simplifiedInvoice();
    refuses(input, undefined as unknown as string, /required/);
    refuses(input, 'AQID', /not a ZATCA QR code/);
    refuses(input, qrOf(simplifiedInvoice({ seller: { ...input.seller, vatNumber: '312345678900003' } })), /VAT number 312345678900003/);
    refuses(input, qrOf(simplifiedInvoice({ lines: [input.lines[0]!] })), /invoice of 4025\.00/);
    refuses(input, qrOf(simplifiedInvoice({ issueTime: '10:16:00' })), /2026-12-20T10:16:00/);
  });

  it('accepts the QR codes of phase 1, and the one that ZATCA makes for a standard invoice', () => {
    const { seller } = simplifiedInvoice();
    const fields = { sellerName: seller.name, vatNumber: seller.vatNumber, timestamp: '2026-12-20T07:15:00Z', total: '4181.98', vatTotal: '545.48' };
    invoiceHtml(simplifiedInvoice(), { qr: encodeQr(fields), now: NOW });
    invoiceHtml(standardInvoice(), { qr: encodeQr({ ...fields, invoiceHash: 'x', total: '4181.980' }), now: NOW });
  });
});

describe('readQr', () => {
  it('reads the QR code of a signed invoice', () => {
    const signed = signInvoice(standardInvoice(), signer, { now: NOW });
    assert.equal(readQr(signed.xml), signed.qr);
    assert.equal(readQr(signed.xml.replace(/>\s+</g, '><')), signed.qr);
  });

  it('returns undefined when there is none', () => {
    assert.equal(readQr(signInvoice(standardInvoice(), signer, { now: NOW }).xml.replace('>QR<', '>QX<')), undefined);
    assert.equal(readQr('<Invoice/>'), undefined);
  });
});
