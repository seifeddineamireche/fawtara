import { EXEMPTION_REASONS, GENESIS_PIH } from './codes.js';
import { EXCHANGE_RATE_SCALE, formatScaled, formatScaledMinimal, MONEY_SCALE, QUANTITY_SCALE, RATE_SCALE } from './decimal.js';
import { decodeQr } from './qr.js';
import { qrSvg } from './qr-code.js';
import type { Address, BuyerIdScheme, InvoiceInput, PaymentMeansCode, SellerIdScheme, ValidateOptions, VatCategory } from './types.js';
import { analyzeInvoice, InvoiceValidationError, type Adjustment, type Analysis, type NormalizedBreakdown } from './validate.js';

/** An invoice to print. The counter and the previous hash are not printed, so they can be left out. */
export type PrintableInvoice = Omit<InvoiceInput, 'icv' | 'pih'> & Partial<Pick<InvoiceInput, 'icv' | 'pih'>>;

export interface PrintOptions extends ValidateOptions {
  /**
   * Content of the QR code, base64: the `qr` of the signed invoice. A standard invoice needs the one that ZATCA puts in
   * the cleared XML: `readQr(cleared.clearedInvoice)`.
   */
  qr: string;
  /** "a4" (the default for standard invoices) or "receipt", for paper of 80 or 58 mm (the default for simplified ones). */
  format?: 'a4' | 'receipt';
  /** "ar-en" (the default) prints the labels in Arabic and English, "ar" in Arabic only. ZATCA requires Arabic. */
  language?: 'ar-en' | 'ar';
  /** Address of the logo: a URL, or a "data:" URL to keep the page in one file. */
  logo?: string;
}

/** Arabic and English. The Arabic words are those of ZATCA's e-invoicing resolution (Annex 2) where it has them. */
type Label = readonly [ar: string, en: string];

export const TITLES = {
  standard: ['فاتورة ضريبية', 'Tax Invoice'],
  simplified: ['فاتورة ضريبية مبسطة', 'Simplified Tax Invoice'],
  'credit-note': ['إشعار دائن', 'Credit Note'],
  'debit-note': ['إشعار مدين', 'Debit Note'],
} satisfies Record<string, Label>;

const L = {
  prepayment: ['دفعة مسبقة', 'Prepayment'],
  selfBilled: ['الفاتورة أصدرت من العميل بالنيابة عن المورد', 'Self-billed Invoice'],
  number: ['الرقم التسلسلي', 'Number'],
  issueDate: ['تاريخ الإصدار', 'Issue date'],
  supplyDate: ['تاريخ التوريد', 'Supply date'],
  supplyPeriod: ['فترة التوريد', 'Supply period'],
  paymentMeans: ['طريقة الدفع', 'Payment'],
  billingReference: ['رقم الفاتورة الأصلية', 'Original invoice'],
  noteReason: ['سبب الإصدار', 'Reason'],
  exchangeRate: ['سعر الصرف', 'Exchange rate'],
  seller: ['المورد', 'Seller'],
  buyer: ['العميل', 'Buyer'],
  vatNumber: ['رقم تسجيل ضريبة القيمة المضافة', 'VAT number'],
  item: ['وصف السلعة أو الخدمة', 'Description'],
  quantity: ['الكمية', 'Quantity'],
  unitPrice: ['سعر الوحدة', 'Unit price'],
  price: ['الكمية × سعر الوحدة', 'Quantity × unit price'],
  discount: ['الخصم', 'Discount'],
  charge: ['الرسوم الإضافية', 'Charges'],
  net: ['المبلغ (غير شامل ضريبة القيمة المضافة)', 'Amount (excl. VAT)'],
  vatRate: ['معدل الضريبة', 'VAT rate'],
  vat: ['مبلغ ضريبة القيمة المضافة', 'VAT amount'],
  gross: ['المبلغ (شامل ضريبة القيمة المضافة)', 'Amount (incl. VAT)'],
  prepayments: ['الدفعات المسبقة', 'Prepayments'],
  date: ['التاريخ', 'Date'],
  linesTotal: ['مجموع البنود', 'Total of the items'],
  taxExclusive: ['الإجمالي (غير شامل ضريبة القيمة المضافة)', 'Total (excl. VAT)'],
  vatTotal: ['إجمالي ضريبة القيمة المضافة', 'Total VAT'],
  taxInclusive: ['الإجمالي (شامل ضريبة القيمة المضافة)', 'Total (incl. VAT)'],
  includesVat: ['المبلغ يشمل ضريبة القيمة المضافة', 'Amount includes VAT'],
  prepaid: ['الدفعات المسبقة (شامل ضريبة القيمة المضافة)', 'Prepaid (incl. VAT)'],
  payable: ['المبلغ المستحق للدفع', 'Amount due'],
  treatment: ['المعاملة الضريبية المنطبقة على التوريد', 'Tax treatment applied to the supply'],
  note: ['ملاحظات', 'Notes'],
} satisfies Record<string, Label>;

const CATEGORY_AMOUNTS: Record<VatCategory, Label> = {
  S: ['المبلغ الخاضع للضريبة', 'Taxable amount'],
  Z: ['التوريدات الخاضعة لنسبة الصفر', 'Zero rated supplies'],
  E: ['التوريدات المعفاة من الضريبة', 'Exempt supplies'],
  O: ['التوريدات غير الخاضعة للضريبة', 'Supplies not subject to VAT'],
};

const PAYMENT_MEANS: Partial<Record<PaymentMeansCode, Label>> = {
  '10': ['نقدًا', 'Cash'],
  '30': ['آجل', 'Credit'],
  '42': ['حساب مصرفي', 'Bank account'],
  '48': ['بطاقة مصرفية', 'Bank card'],
};

const ID_SCHEMES: Record<SellerIdScheme | BuyerIdScheme, Label> = {
  CRN: ['السجل التجاري', 'Commercial registration'],
  MOM: ['ترخيص وزارة الشؤون البلدية والقروية', 'Municipal license'],
  MLS: ['ترخيص وزارة الموارد البشرية والتنمية الاجتماعية', 'Human resources ministry license'],
  '700': ['رقم 700', '700 number'],
  SAG: ['ترخيص الاستثمار', 'Investment license'],
  OTH: ['معرف آخر', 'Other ID'],
  TIN: ['الرقم الضريبي المميز', 'TIN'],
  NAT: ['رقم الهوية الوطنية', 'National ID'],
  GCC: ['الهوية الخليجية', 'GCC ID'],
  IQA: ['رقم الإقامة', 'Iqama number'],
  PAS: ['رقم جواز السفر', 'Passport number'],
};

const STANDARD_RATE = 1500n;
const ARABIC = /[\u0600-\u06ff]/;
const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);
/** A text of the invoice, kept apart from the direction of the text around it. */
const given = (value: string) => `<bdi>${escapeHtml(value.trim())}</bdi>`;
/** A number, a date or a code: always from left to right. */
const ltr = (value: string) => `<bdi dir="ltr">${escapeHtml(value)}</bdi>`;

function money(value: bigint): string {
  return ltr(formatScaled(value, MONEY_SCALE).replace(/\B(?=(\d{3})+\.)/g, ','));
}

const rateText = (rate: bigint) => `${formatScaledMinimal(rate, RATE_SCALE)}%`;

const sum = (adjustments: readonly Adjustment[], charge: boolean) =>
  adjustments.reduce((total, a) => (a.charge === charge ? total + a.amount : total), 0n);

/** Label and value pairs. */
type Row = readonly [label: string, value: string, className?: string];

class Renderer {
  private readonly invoice: PrintableInvoice;
  private readonly analysis: Analysis;
  private readonly bilingual: boolean;
  private readonly hasDiscounts: boolean;
  private readonly hasCharges: boolean;

  constructor(invoice: PrintableInvoice, analysis: Analysis, bilingual: boolean) {
    this.invoice = invoice;
    this.analysis = analysis;
    this.bilingual = bilingual;
    this.hasDiscounts = analysis.lines.some((line) => line.adjustments.some((a) => !a.charge));
    this.hasCharges = analysis.lines.some((line) => line.adjustments.some((a) => a.charge));
  }

  label([ar, en]: Label): string {
    return this.bilingual ? `${ar} <span class="en" lang="en" dir="ltr">${en}</span>` : ar;
  }

  title(): Label {
    const { type, kind } = this.invoice;
    return type === 'credit-note' || type === 'debit-note' ? TITLES[type] : TITLES[kind];
  }

  heading(): string {
    const marks: Label[] = [];
    if (this.invoice.type === 'prepayment') marks.push(L.prepayment);
    if (this.invoice.transaction?.selfBilled) marks.push(L.selfBilled);
    return `<h1>${this.label(this.title())}</h1>${marks.map((m) => `<p class="mark">${this.label(m)}</p>`).join('')}`;
  }

  /** Number, dates and references. */
  details(): Row[] {
    const { invoice, analysis } = this;
    const rows: Row[] = [
      [this.label(L.number), given(invoice.number)],
      [this.label(L.issueDate), ltr(`${invoice.issueDate} ${invoice.issueTime}`)],
    ];
    if (invoice.supplyDate && invoice.supplyEndDate) {
      rows.push([this.label(L.supplyPeriod), `${ltr(invoice.supplyDate)} – ${ltr(invoice.supplyEndDate)}`]);
    } else if (invoice.supplyDate) {
      rows.push([this.label(L.supplyDate), ltr(invoice.supplyDate)]);
    }
    if (invoice.type === 'credit-note' || invoice.type === 'debit-note') {
      if (invoice.billingReference) rows.push([this.label(L.billingReference), given(invoice.billingReference)]);
      if (invoice.noteReason) rows.push([this.label(L.noteReason), given(invoice.noteReason)]);
    }
    const payment = invoice.paymentMeansCode && PAYMENT_MEANS[invoice.paymentMeansCode];
    if (payment) rows.push([this.label(L.paymentMeans), this.label(payment)]);
    if (analysis.exchangeRate !== null) {
      const rate = formatScaledMinimal(analysis.exchangeRate, EXCHANGE_RATE_SCALE);
      rows.push([this.label(L.exchangeRate), ltr(`1 ${analysis.currency} = ${rate} SAR`)]);
    }
    return rows;
  }

  party(who: 'seller' | 'buyer'): string {
    const party = this.invoice[who];
    if (!party) return '';
    const rows: Row[] = [];
    if (party.vatNumber?.trim()) rows.push([this.label(L.vatNumber), ltr(party.vatNumber)]);
    if (party.id) rows.push([this.label(ID_SCHEMES[party.id.scheme]), given(party.id.value)]);
    const name = party.name?.trim() ? `<p class="name">${given(party.name)}</p>` : '';
    const address = party.address ? `<p>${this.address(party.address)}</p>` : '';
    if (!name && !address && rows.length === 0) return '';
    return `<section class="party"><h2>${this.label(L[who])}</h2>${name}${address}${this.pairs(rows)}</section>`;
  }

  /** The order of the Saudi national address: 2322 street, district, city 12211 - 8228. */
  private address(address: Address): string {
    const { street, additionalStreet, buildingNumber, additionalNumber, district, city, postalCode, region, countryCode } = address;
    const join = (parts: Array<string | undefined>, separator: string) =>
      parts.map((p) => p?.trim()).filter(Boolean).join(separator);
    const place = join([join([city, postalCode], ' '), additionalNumber], ' - ');
    const parts = [join([buildingNumber, street], ' '), additionalStreet, district, place, region === city ? undefined : region];
    const arabic = ARABIC.test(parts.join(''));
    const text = join(parts, arabic ? '، ' : ', ');
    return `${text ? given(text) + (arabic ? '، ' : '<br>') : ''}${this.country(countryCode)}`;
  }

  private country(code: string): string {
    const name = (language: string) => {
      try {
        return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code;
      } catch {
        return code;
      }
    };
    // The address may be in another language, so the country has its Arabic name.
    return this.bilingual && code !== 'SA' ? `${given(name('ar'))} ${given(name('en'))}` : given(name('ar'));
  }

  pairs(rows: readonly Row[]): string {
    if (rows.length === 0) return '';
    return `<table class="pairs">${rows
      .map(([label, value, className]) => `<tr${className ? ` class="${className}"` : ''}><th scope="row">${label}</th><td>${value}</td></tr>`)
      .join('')}</table>`;
  }

  private rate(group: { category: VatCategory; rate: bigint }): string {
    if (group.category === 'E') return this.label(['معفاة', 'Exempt']);
    if (group.category === 'O') return this.label(['غير خاضعة', 'Not subject']);
    return ltr(rateText(group.rate));
  }

  /** All columns that a tax invoice must show. */
  linesTable(): string {
    const { hasDiscounts, hasCharges } = this;
    const columns: Label[] = [L.item, L.quantity, L.unitPrice];
    if (hasDiscounts) columns.push(L.discount);
    if (hasCharges) columns.push(L.charge);
    columns.push(L.net, L.vatRate, L.vat, L.gross);
    const rows = this.analysis.lines.map((line) => {
      const cells = [given(line.name), ltr(formatScaledMinimal(line.quantity, QUANTITY_SCALE)), money(line.unitPrice)];
      if (hasDiscounts) cells.push(money(sum(line.adjustments, false)));
      if (hasCharges) cells.push(money(sum(line.adjustments, true)));
      cells.push(money(line.net), this.rate(line), money(line.vat), money(line.total));
      return cells;
    });
    return this.table(columns, rows);
  }

  private table(columns: readonly Label[], rows: ReadonlyArray<readonly string[]>): string {
    const head = columns.map((c) => `<th scope="col">${this.label(c)}</th>`).join('');
    const body = rows.map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n');
    return `<table class="lines"><thead><tr>${head}</tr></thead><tbody>\n${body}\n</tbody></table>`;
  }

  /** The lines for narrow paper. A simplified invoice needs only the price with VAT of each line. */
  linesList(): string {
    const row = (label: string, value: string) => `<tr><td>${label}</td><td>${value}</td></tr>`;
    const items = this.analysis.lines.map((line) => {
      const quantity = ltr(formatScaledMinimal(line.quantity, QUANTITY_SCALE));
      const rows = [
        `<tr class="name"><td colspan="2">${given(line.name)}</td></tr>`,
        row(`${quantity} × ${money(line.unitPrice)}`, `<b>${money(line.total)}</b>`),
      ];
      if (line.adjustments.some((a) => !a.charge)) rows.push(row(this.label(L.discount), money(sum(line.adjustments, false))));
      if (line.adjustments.some((a) => a.charge)) rows.push(row(this.label(L.charge), money(sum(line.adjustments, true))));
      if (this.invoice.kind === 'standard') {
        rows.push(row(this.label(L.net), money(line.net)), row(`${this.label(L.vat)} (${this.rate(line)})`, money(line.vat)));
      }
      return `<tbody>${rows.join('')}</tbody>`;
    });
    const head = `<thead><tr><th scope="col">${this.label(L.price)}</th><th scope="col">${this.label(L.gross)}</th></tr></thead>`;
    return `<table class="items">${head}\n${items.join('\n')}\n</table>`;
  }

  prepayments(format: 'a4' | 'receipt'): string {
    const { prepayments } = this.analysis;
    if (prepayments.length === 0) return '';
    const heading = `<h2>${this.label(L.prepayments)}</h2>`;
    const columns: Label[] = [L.number, L.date, L.net, L.vatRate, L.vat, L.gross];
    const rows = prepayments.map((p) => [
      given(p.number),
      ltr(p.issueDate),
      money(p.taxable),
      this.rate(p),
      money(p.tax),
      money(p.taxable + p.tax),
    ]);
    if (format === 'a4') return `<section>${heading}${this.table(columns, rows)}</section>`;
    return `<section>${heading}${rows.map((cells) => this.pairs(cells.map((cell, i) => [this.label(columns[i]!), cell]))).join('')}</section>`;
  }

  /** The VAT groups with an amount. A group can be there for a deducted prepayment only. */
  private groups(): NormalizedBreakdown[] {
    const { breakdown } = this.analysis;
    const used = breakdown.filter((group) => group.taxable !== 0n);
    return used.length > 0 ? used : breakdown.slice(0, 1);
  }

  totals(): Row[] {
    const { analysis } = this;
    const { currency } = analysis;
    const rows: Row[] = [];
    const add = (label: Label, value: bigint, className?: string, unit = currency) =>
      rows.push([this.label(label), `${money(value)} ${ltr(unit)}`, className]);
    if (analysis.adjustments.length > 0) add(L.linesTotal, analysis.lineExtension);
    if (analysis.adjustments.some((a) => !a.charge)) add(L.discount, -analysis.discounts);
    if (analysis.adjustments.some((a) => a.charge)) add(L.charge, analysis.charges);
    const groups = this.groups();
    for (const group of groups) {
      const [ar, en] = CATEGORY_AMOUNTS[group.category];
      add(group.category === 'S' ? [`${ar} (${rateText(group.rate)})`, `${en} (${rateText(group.rate)})`] : [ar, en], group.taxable);
    }
    if (groups.length > 1) add(L.taxExclusive, analysis.taxExclusive);
    add(L.vatTotal, analysis.vat);
    // The resolution asks for the VAT total in riyals, also when the invoice is in another currency.
    if (analysis.exchangeRate !== null) add(L.vatTotal, analysis.vatInSar, undefined, 'SAR');
    const total = analysis.taxExclusive + analysis.vat;
    add(L.taxInclusive, total, 'strong');
    if (analysis.prepayments.length > 0) {
      add(L.prepaid, -analysis.prepaid);
      add(L.payable, total - analysis.prepaid, 'strong');
    }
    return rows;
  }

  /** Why a supply is not taxed at the standard rate (Article 53(5)(k) of the VAT regulations). */
  treatment(): string {
    const texts = this.groups().flatMap((group): string[] => {
      if (group.category === 'S') {
        if (group.rate === STANDARD_RATE) return [];
        const [used, standard] = [rateText(group.rate), rateText(STANDARD_RATE)];
        return [this.label([`طبقت نسبة ${used} بدلًا من النسبة الأساسية ${standard}`, `Taxed at ${used}, not at the standard rate of ${standard}`])];
      }
      const { exemptionReason = '', exemptionReasonCode = '' } = group;
      const official = EXEMPTION_REASONS[exemptionReasonCode];
      if (!official?.arabicText) return [given(exemptionReason)];
      return [this.label([official.arabicText, escapeHtml(official.text ?? exemptionReason)])];
    });
    if (texts.length === 0) return '';
    return `<section class="text"><h2>${this.label(L.treatment)}</h2>${texts.map((t) => `<p>${t}</p>`).join('')}</section>`;
  }

  note(): string {
    const note = this.invoice.note?.trim();
    return note ? `<section class="text"><h2>${this.label(L.note)}</h2><p class="note">${given(note)}</p></section>` : '';
  }

  statement(): string {
    return `<p class="statement">${this.label(L.includesVat)}</p>`;
  }
}

const COMMON_CSS = `*{box-sizing:border-box;margin:0;padding:0}
body{margin:0 auto;color:#000;background:#fff;font-family:"Segoe UI",Tahoma,"Noto Naskh Arabic","Geeza Pro",Arial,sans-serif;line-height:1.5}
table{border-collapse:collapse;width:100%}
th{font-weight:inherit;text-align:start}
bdi{overflow-wrap:anywhere}
bdi[dir=ltr]{white-space:nowrap}
h1,h2,.name,.strong{font-weight:700}
.en{display:inline-block;font-size:.85em;font-weight:400}
.note{white-space:pre-line}
.logo{max-width:100%}
.qr svg{display:block}
.totals td{white-space:nowrap}
tr,.items tbody,.totals,.qr,.party{break-inside:avoid}
`;

const CSS = {
  a4: `${COMMON_CSS}@page{size:A4;margin:12mm}
body{max-width:186mm;font-size:10pt}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;margin-bottom:5mm}
h1{font-size:18pt;line-height:1.3}
h2{font-size:10pt;margin-bottom:1mm}
.logo{max-height:22mm;margin-bottom:3mm}
.qr svg{width:40mm;height:40mm}
.head .pairs{width:auto;margin-top:2mm}
.head .pairs th{padding-inline-end:6mm}
.parties{display:flex;gap:6mm;margin-bottom:5mm}
.party{flex:1;border:1px solid #999;padding:3mm}
.party .pairs{margin-top:1mm}
.party .pairs th{padding-inline-end:3mm}
.pairs td{font-weight:600}
.lines{margin-bottom:5mm;font-size:9pt}
.lines th,.lines td{border:1px solid #999;padding:1.5mm;vertical-align:top}
.lines th{background:#eee;font-weight:600;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lines .en{display:block;text-align:right}
.bottom{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm}
.notes{flex:1}
.totals{width:96mm}
.totals th,.totals td{border-bottom:1px solid #ccc;padding:1mm 0}
.totals td{text-align:end;padding-inline-start:4mm}
.totals .strong th,.totals .strong td{border-bottom:1px solid #000;font-weight:700}
.statement{margin-top:1mm}
.text{margin-bottom:4mm}
@media screen{body{padding:12mm 0}}
`,
  receipt: `${COMMON_CSS}@page{margin:0}
body{max-width:72mm;padding:2mm 0;font-size:9pt;line-height:1.4}
header,.qr,.statement{text-align:center}
h1{font-size:12pt}
h2{font-size:9pt}
.logo{max-height:20mm;margin:0 auto 1mm}
section,.head{border-top:1px dashed #000;padding:1.5mm 0}
.items{border-top:1px dashed #000;margin-bottom:1.5mm}
.items th,.items td{vertical-align:bottom}
.items thead th{border-bottom:1px solid #000}
.items .name td{padding-top:1mm}
.items thead .en{display:block;text-align:right}
.items thead th:last-child .en{text-align:left}
.pairs+.pairs{margin-top:1.5mm}
.pairs th{padding-inline-end:2mm}
.pairs td,.items :is(th,td):last-child:not([colspan]){text-align:end}
.qr svg{width:44mm;height:44mm;max-width:100%;margin:1mm auto 0}
`,
} as const;

/** Refuses the QR code of another invoice. Only what does not depend on ZATCA is compared. */
function checkQr(invoice: PrintableInvoice, analysis: Analysis, payload: unknown): void {
  const fail = (message: string): never => {
    throw new InvoiceValidationError([{ code: 'FAWTARA-QR', field: 'qr', message }]);
  };
  if (typeof payload !== 'string' || payload.trim() === '') return fail('The QR code of the signed or cleared invoice is required.');
  let qr;
  try {
    qr = decodeQr(payload);
  } catch {
    return fail('The QR code is not a ZATCA QR code.');
  }
  if (qr.vatNumber === undefined || qr.total === undefined) return fail('The QR code is not a ZATCA QR code.');
  if (qr.vatNumber !== invoice.seller.vatNumber) return fail(`The QR code is for the VAT number ${qr.vatNumber}, not for this seller.`);
  const total = analysis.taxExclusive + analysis.vat;
  const amounts = [total, total - analysis.prepaid].map((v) => Number(formatScaled(v, MONEY_SCALE)));
  if (!amounts.includes(Number(qr.total))) return fail(`The QR code is for an invoice of ${qr.total}. The amount of this one is different.`);
  // fawtara writes the time of its own QR codes as it is on the invoice.
  const time = `${invoice.issueDate}T${invoice.issueTime}`;
  if (invoice.kind === 'simplified' && qr.invoiceHash !== undefined && qr.timestamp?.replace(/Z$/, '') !== time) {
    return fail(`The QR code is for an invoice of ${qr.timestamp}, and this one is of ${time}.`);
  }
}

/**
 * Builds a page to print, or to turn into a PDF with a browser: one HTML document with no script and no other file. It
 * has the fields that Annex 2 of ZATCA's e-invoicing resolution wants to be visible, for the kind of the invoice.
 * Throws InvoiceValidationError when the invoice is not valid, or when the QR code is not of this invoice.
 */
export function invoiceHtml(invoice: PrintableInvoice, options: PrintOptions): string {
  // Same checks and amounts as when it was signed. The counter and the hash are not printed.
  const analysis = analyzeInvoice({ ...invoice, icv: invoice.icv ?? 1, pih: invoice.pih ?? GENESIS_PIH }, options);
  if (analysis.issues.length > 0) throw new InvoiceValidationError(analysis.issues);
  checkQr(invoice, analysis, options?.qr);
  const { format = invoice.kind === 'standard' ? 'a4' : 'receipt', language = 'ar-en', logo } = options;
  if (format !== 'a4' && format !== 'receipt') throw new RangeError('The format must be "a4" or "receipt".');
  if (language !== 'ar-en' && language !== 'ar') throw new RangeError('The language must be "ar-en" or "ar".');

  const r = new Renderer(invoice, analysis, language === 'ar-en');
  const qr = `<div class="qr">${qrSvg(options.qr.trim())}</div>`;
  const picture = logo ? `<img class="logo" src="${escapeHtml(logo)}" alt="">` : '';
  const totals = `<div class="totals">${r.pairs(r.totals())}${r.statement()}</div>`;
  const body =
    format === 'a4'
      ? [
          `<header><div class="head">${picture}${r.heading()}${r.pairs(r.details())}</div>${qr}</header>`,
          `<div class="parties">${r.party('seller')}${r.party('buyer')}</div>`,
          r.linesTable(),
          r.prepayments(format),
          `<div class="bottom"><div class="notes">${r.treatment()}${r.note()}</div>${totals}</div>`,
        ]
      : [
          `<header>${picture}${r.heading()}</header>`,
          `<div class="head">${r.pairs(r.details())}</div>`,
          r.party('seller'),
          r.party('buyer'),
          r.linesList(),
          r.prepayments(format),
          `<section>${totals}</section>`,
          r.treatment(),
          r.note(),
          qr,
        ];
  const title = `${r.title()[0]} ${invoice.number.trim()}`;
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${CSS[format]}</style>
</head>
<body class="${format}">
${body.filter(Boolean).join('\n')}
</body>
</html>
`;
}

/**
 * Reads the QR code from the XML of an invoice, for example from the `clearedInvoice` that ZATCA returns. Returns
 * undefined when the XML has none.
 */
export function readQr(xml: string): string | undefined {
  for (const [, reference = ''] of xml.matchAll(/<cac:AdditionalDocumentReference[^>]*>([^]*?)<\/cac:AdditionalDocumentReference>/g)) {
    if (!/<cbc:ID[^>]*>\s*QR\s*<\/cbc:ID>/.test(reference)) continue;
    return /<cbc:EmbeddedDocumentBinaryObject[^>]*>\s*([A-Za-z0-9+/=]+)\s*</.exec(reference)?.[1];
  }
  return undefined;
}
