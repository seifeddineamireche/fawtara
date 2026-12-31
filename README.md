# fawtara

[![CI](https://github.com/seifeddineamireche/fawtara/actions/workflows/ci.yml/badge.svg)](https://github.com/seifeddineamireche/fawtara/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[العربية](README.ar.md)

Zero-dependency TypeScript library for **Saudi e-invoicing (ZATCA / FATOORA), Phase 1 and Phase 2**.
It builds the UBL 2.1 XML, signs it (XAdES, ECDSA secp256k1), creates the QR code, keeps the invoice counter and hash
chain, and prints the invoice in Arabic and English.

> **Unofficial.** fawtara is not made, endorsed or certified by the Zakat, Tax and Customs Authority (ZATCA).
> As ZATCA itself states, passing its SDK checks does not mean an invoice is approved, and it does not remove
> your responsibility to meet the e-invoicing regulation. Test with the ZATCA sandbox before going live.

مكتبة TypeScript مفتوحة المصدر وبدون أي اعتماديات، لإصدار الفواتير الإلكترونية في السعودية (المرحلة الأولى والثانية):
بناء ملف UBL 2.1، والتوقيع الرقمي، ورمز QR، وسلسلة ربط الفواتير. المكتبة غير رسمية وغير تابعة لهيئة الزكاة والضريبة والجمارك.
[الشرح الكامل بالعربية](README.ar.md).

## Checked against the official ZATCA SDK

[`scripts/zatca-sdk-check.mjs`](scripts/zatca-sdk-check.mjs) signs twenty sample invoices with fawtara and runs
them through the official [ZATCA SDK](https://sandbox.zatca.gov.sa/downloadSDK). Results of 29 December 2026 with SDK
**238-R3.4.9** on Java 17: **20 of 20 invoices passed.**

| Sample | Kind | XSD | EN 16931 | KSA | QR | Signature | PIH |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `simplified-invoice` | Simplified tax invoice (B2C) | passed | passed | passed | passed | passed | passed |
| `standard-invoice` | Standard tax invoice (B2B) | passed | passed | passed | not checked | not checked | passed |
| `simplified-credit-note` | Credit note for a simplified invoice | passed | passed | passed | passed | passed | passed |
| `standard-debit-note` | Debit note for a standard invoice | passed | passed | passed | not checked | not checked | passed |
| `simplified-mixed-vat` | Standard rate, zero rated and exempt lines | passed | passed | passed | passed | passed | passed |
| `simplified-decimal-quantity` | Decimal quantity (12.5 litres) | passed | passed | passed | passed | passed | passed |
| `simplified-discounts` | Discounts and charges on lines and on the invoice | passed | passed | passed | passed | passed | passed |
| `simplified-discount-mixed-vat` | Percentage discount on two VAT categories | passed | passed | passed | passed | passed | passed |
| `simplified-taxed-delivery` | Taxed delivery of zero rated goods | passed | passed | passed | passed | passed | passed |
| `standard-charge-percent` | Percentage discount and charge on the invoice | passed | passed | passed | not checked | not checked | passed |
| `standard-export` | Export invoice | passed | passed | passed | not checked | not checked | passed |
| `simplified-summary` | Summary invoice for a period | passed | passed | passed | passed | passed | passed |
| `standard-prepayment` | Standard invoice for a prepayment | passed | passed | passed | not checked | not checked | passed |
| `simplified-prepayment` | Simplified invoice for a prepayment | passed | passed | passed | passed | passed | passed |
| `standard-after-prepayment` | Final invoice, one prepayment deducted | passed | passed | passed | not checked | not checked | passed |
| `simplified-after-prepayments` | Final invoice, three prepayments with other VAT rates | passed | passed | passed | passed | passed | passed |
| `standard-usd` | Invoice in US dollars, example 3 of ZATCA's VAT invoicing guideline | passed | passed | passed | not checked | not checked | passed |
| `simplified-usd` | Discounts and a charge in US dollars | passed | passed | passed | passed | passed | passed |
| `standard-export-eur` | Export invoice in euros | passed | passed | passed | not checked | not checked | passed |
| `simplified-usd-after-prepayment` | Final invoice in US dollars, one prepayment deducted | passed | passed | passed | passed | passed | passed |

- The SDK checks the QR code and the signature of simplified invoices only.
- The KSA rules give one warning on the simplified samples, `BR-KSA-98` (report within 24 hours), because the sample
  dates are fixed.
- The invoices were signed with a throwaway self-signed test certificate, not one issued by ZATCA (see below).
- ZATCA's readme asks for **Java 11 to 14**, because newer versions have no secp256k1 support: the SDK then logs
  `Curve not supported: secp256k1` and rejects every signature value. On these versions, the script tells Java to use
  the Bouncy Castle library that the SDK already contains. The first twelve samples also passed on Java 11.

To run the check yourself, download the SDK, then:

```sh
npm run check:zatca-sdk -- --sdk path/to/zatca-einvoicing-sdk-Java-238-R3.4.9 --java path/to/bin/java
```

The sample key shipped with SDK 3.4.9 does not match its sample certificate. The script detects this and signs with
a throwaway self-signed certificate instead.

## Checked against ZATCA's developer portal

[`scripts/zatca-sandbox-check.mjs`](scripts/zatca-sandbox-check.mjs) runs the whole onboarding flow against ZATCA's
developer portal (sandbox API) with made-up data. Result on 21 December 2026: **every step passed, with no warnings.**

| Step | Result |
| --- | --- |
| Compliance CSID for a CSR made by `createCsr` | issued |
| Compliance checks: standard and simplified invoice, credit note and debit note (6 invoices) | passed, HTTP 200 |
| Production CSID | issued |
| Reporting of a simplified invoice | `REPORTED` |
| Clearance of a standard invoice | `CLEARED`, stamped invoice returned |

- The compliance certificate is issued for fawtara's CSR, and the signatures of the 6 invoices verify with it.
- The developer portal answers the production CSID request with a fixed test certificate (VAT number
  399999999900003) that does not match the CSR key. Reporting and clearance accepted the invoices anyway, so these
  two steps check the API calls and the invoice content, not a signature made with a production certificate.
- The simulation and production environments need a real OTP from a taxpayer's Fatoora account, so they were not
  tested.

## Install

```sh
npm install fawtara
```

Node.js 20 or later. ESM only.

## Sign a simplified invoice (B2C)

```ts
import { signInvoice, GENESIS_PIH } from 'fawtara';

const invoice = signInvoice(
  {
    kind: 'simplified',
    number: 'SME-0001',
    issueDate: '2026-12-20',
    issueTime: '10:15:00',
    icv: 1, // invoice counter of this device
    pih: GENESIS_PIH, // previous invoice hash; GENESIS_PIH for the first invoice
    seller: {
      name: 'مؤسسة المثال التجارية',
      vatNumber: '399999999900003',
      id: { scheme: 'CRN', value: '1010010000' },
      address: {
        street: 'طريق الملك فهد',
        buildingNumber: '2322',
        additionalNumber: '8228',
        district: 'العليا',
        city: 'الرياض',
        postalCode: '12211',
        countryCode: 'SA',
      },
    },
    lines: [
      { name: 'حاسوب محمول', quantity: 1, unitPrice: '3500.00' },
      { name: 'فأرة لاسلكية', quantity: 3, unitPrice: '45.50' },
    ],
  },
  {
    certificate: process.env.ZATCA_CERTIFICATE!, // PEM, base64, or the API's binarySecurityToken
    privateKey: process.env.ZATCA_PRIVATE_KEY!, // secp256k1 key, PEM or base64
  },
);

invoice.xml; // signed UBL 2.1 XML, ready for the reporting API
invoice.qr; // content of the QR code: see "Print an invoice"
invoice.invoiceHash; // the `pih` of the next invoice
invoice.totals; // { taxExclusive: '3636.50', vat: '545.48', taxInclusive: '4181.98', ... }
```

`InvoiceChain` can keep `icv` and `pih` for you: see
[Invoice counter and previous hash](#invoice-counter-and-previous-hash).

## Standard invoices (B2B), credit and debit notes

```ts
const invoice = signInvoice(
  {
    kind: 'standard',
    type: 'invoice', // or 'credit-note' / 'debit-note'
    number: 'STD-0001',
    issueDate: '2026-12-20',
    issueTime: '10:15:00',
    supplyDate: '2026-12-20', // required on standard invoices
    paymentMeansCode: '42', // 10 cash, 30 credit, 42 bank account, 48 card, 1 not defined
    icv: 2,
    pih: previous.invoiceHash,
    seller,
    buyer: {
      name: 'شركة المشتري المحدودة',
      vatNumber: '399999999800003',
      address: {
        street: 'شارع التحلية',
        buildingNumber: '1111',
        additionalNumber: '2222',
        district: 'الروضة',
        city: 'جدة',
        postalCode: '23435',
        countryCode: 'SA',
      },
    },
    lines: [{ name: 'خدمة استشارية', quantity: 10, unitPrice: '250.00' }],
  },
  signer,
);
```

Credit and debit notes also need `billingReference` (the original invoice number) and `noteReason`.

## Discounts and charges

A line and the whole invoice can have `discounts` and `charges`, each with an `amount` or a `percent`:

```ts
const input = {
  // ...
  lines: [
    { name: 'حاسوب محمول', quantity: 1, unitPrice: '3500.00', discounts: [{ percent: 10, reason: 'عرض نهاية العام' }] },
    { name: 'فأرة لاسلكية', quantity: 3, unitPrice: '45.50' },
  ],
  discounts: [{ amount: '50.00', reason: 'قسيمة خصم' }],
  charges: [{ amount: '25.00', reasonCode: 'DL', reason: 'توصيل' }],
};
computeTotals(input).payable; // '3750.73'
```

- Amounts are without VAT, and VAT is worked out on the price after them.
- A percentage of a line is taken from quantity × unit price. A percentage of the invoice is taken from the sum of the
  lines. Percentages are not taken from each other: 10% and 5% are 15% together.
- ZATCA asks for a `reasonCode` on charges, such as `DL` (delivery) or `PC` (packing). `CHARGE_REASONS` lists the codes,
  and `DISCOUNT_REASONS` those for discounts, where the code is optional.
- When the lines have different VAT categories or rates, a `percent` applies to each of them. An `amount` has to say where
  it belongs, with `vatCategory` and, when needed, `vatRate`. A charge can also be standard rated when no line is, such as
  the delivery of medicines: `{ amount: '15.00', reasonCode: 'DL', vatCategory: 'S' }`.
- Amounts are rounded half up. ZATCA's rule `BR-KSA-EN16931-03` works percentages out with floating point numbers and
  sometimes gets one halala less (0.14 for 5% of 2.90, which is 0.145). The XML then has the amount only, without the
  percentage, so that a correct invoice gets no warning.

## Prepayments

A payment received in advance needs its own invoice. Give it the type `prepayment`:

```ts
const advance = signInvoice(
  {
    kind: 'standard',
    type: 'prepayment',
    number: 'ADV-0001',
    issueDate: '2026-12-01',
    issueTime: '09:30:00',
    paymentMeansCode: '42',
    // ...
    lines: [{ name: 'دفعة مقدمة عن خدمة استشارية', quantity: 1, unitPrice: '1000.00' }],
  },
  signer,
);
```

Then deduct it from the invoice of the supply:

```ts
const input = {
  // ...
  lines: [{ name: 'خدمة استشارية', quantity: 10, unitPrice: '250.00' }],
  prepayments: [
    {
      number: 'ADV-0001',
      uuid: advance.uuid, // optional today, but ZATCA says it will be required later
      issueDate: '2026-12-01',
      issueTime: '09:30:00',
      taxableAmount: '1000.00', // without VAT
    },
  ],
};
const totals = computeTotals(input);
totals.taxInclusive; // '2875.00': the invoice is still for the whole supply
totals.prepaid; // '1150.00'
totals.payable; // '1725.00': this is also the total in the QR code
```

- When the prepayment invoice has several VAT categories or rates, give one entry for each of them, with `vatCategory`,
  `vatRate` and `exemptionReasonCode`. The `totals.breakdown` of the prepayment invoice has these values.
- You can deduct a part of a prepayment, and the rest from a later invoice. fawtara does not know what you deducted
  before: keep count of it yourself.
- ZATCA also allows deducting more than the invoice is worth. `payable` is negative then. If you pay the difference back,
  ZATCA asks for a credit note for it.
- Prepayments can be deducted from invoices only, not from credit notes, debit notes or other prepayment invoices.

## Invoices in another currency

The amounts can be in another currency. ZATCA wants the VAT total in riyals too, so give the value of one unit of the
currency in riyals:

```ts
const input = {
  // ...
  currency: 'USD', // ISO 4217 code; 'SAR' when left out
  exchangeRate: '3.75', // 1 USD = 3.75 SAR
  lines: [{ name: 'مواد كيميائية صناعية', quantity: 1250, unitPrice: '40.00' }],
};
const totals = computeTotals(input);
totals.payable; // '57500.00' (USD)
totals.vat; // '7500.00' (USD)
totals.vatInSar; // '28125.00': state it on the printed invoice
```

- fawtara does not look up exchange rates. The VAT regulations ask for the daily rate of the Saudi Central Bank on the date
  the tax becomes due.
- The XML states the rate and the VAT total in riyals. All other amounts are in the currency of the invoice, also those of
  discounts, charges and prepayments.
- ZATCA accepts at most 2 decimals in every currency, also for the dinars of Kuwait and Bahrain and the rial of Oman.
- `CURRENCY_CODES` lists the currencies. Newer codes that ZATCA's rules refuse, such as `MRU` and `VES`, are not in it.
- The VAT total in the QR code is in the currency of the invoice, as ZATCA's security features standard says (BT-110). The
  `-qr` command of ZATCA's SDK writes it in riyals. The SDK accepts both.

## Export, summary, nominal, third party and self-billed invoices

```ts
const input = {
  kind: 'standard',
  transaction: { export: true }, // or summary, nominal, thirdParty, selfBilled
  // ...
};
```

Export invoices have no buyer VAT number: give another identification in `buyer.id`. Simplified summary invoices need the
buyer name, `supplyDate` and `supplyEndDate`. Self-billing is for standard invoices that are not exports.

## Zero rated, exempt and out of scope lines

```ts
lines: [
  { name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' },
  { name: 'خدمة مالية', quantity: 1, unitPrice: '20.00', vatCategory: 'E', exemptionReasonCode: 'VATEX-SA-29' },
];
```

For Z and E codes the official reason text is filled in for you (`EXEMPTION_REASONS` lists them).
Out of scope lines (`O`, code `VATEX-SA-OOS`) need your own `exemptionReason`, the same one on all of them, and cannot be mixed with other categories.

## Validation

Every function checks the invoice first and throws `InvoiceValidationError` with the list of issues.
To check without building:

```ts
import { validateInvoice } from 'fawtara';

const { valid, issues, warnings } = validateInvoice(input);
// issues: [{ code: 'BR-KSA-37', field: 'seller.address.buildingNumber', message: 'Building number must be 4 digits.' }]
// warnings: [{ code: 'BR-KSA-F-08', field: 'seller.id.value', message: 'A CRN number should be 10 digits.' }]
```

Issue codes are the ZATCA rule ids when the check mirrors a ZATCA rule, and `FAWTARA-*` otherwise.

`warnings` lists what ZATCA accepts but warns about, so they never stop an invoice. `buildInvoice` and `signInvoice`
return them too. They cover:

- identification numbers that do not look right: CRN, 700, TIN, national ID and iqama numbers of the wrong length or with
  the wrong first digit, and made up numbers such as 1234567890;
- simplified invoices issued more than 24 hours ago;
- texts that are longer than ZATCA's limits, and item names shorter than 3 characters;
- a VAT total that is the same in riyals as in the other currency of the invoice, as after a wrong exchange rate.

Two warnings are fawtara's own.

`FAWTARA-VAT-NUMBER` is for a tax number that looks mistyped: the VAT number of the seller or the buyer, or the TIN of the
buyer. `createCsr` returns it in its `warnings` too, so look there before you ask ZATCA for a certificate. The 10th digit
is a check digit. No official source says how to work it out, but
[Mohamed Abdelbaky](https://github.com/Mabdelbaky1-lab/saudi-vat-check) found the calculation from numbers that companies
publish. The two numbers of ZATCA's samples have a wrong check digit and get no warning.

`FAWTARA-CERTIFICATE-VAT` comes from `signInvoice` only, when the certificate is for another VAT number than the seller's.
ZATCA refuses such an invoice: "User only allowed to use the vat number that exists in the authentication certificate". It
happens after a test in the sandbox, whose production certificate is always for 399999999900003, or with the certificate of
another company. To find out before you sign, compare the numbers yourself:

```ts
import { parseCertificate } from 'fawtara';

parseCertificate(signer.certificate).vatNumber; // '399999999900003'
```

The buyer submits a self-billed invoice, so there the certificate may also be the buyer's.

On 27 December 2026 the warnings of version 0.4.0 were compared with the rule files of ZATCA SDK 238-R3.4.9 on more
than 5,800 made-up invoices. They were the same, except for one invoice that passed the 24 hour limit while the check
was running.

## Onboarding: CSR and certificates (CSIDs)

Each e-invoicing unit (a POS, a server, an ERP instance) needs its own key and certificate. The OTP comes from the
[Fatoora portal](https://fatoora.zatca.gov.sa) and is valid for one hour.

```ts
import { createCsr, generateKeyPair, signInvoice, ZatcaClient } from 'fawtara';

const { privateKey } = generateKeyPair(); // keep it secret: it signs every invoice of this unit
const csr = createCsr({
  privateKey,
  environment: 'production', // 'sandbox' (developer portal), 'simulation' or 'production'
  commonName: 'POS-001',
  serialNumber: '1-MyCompany|2-1.0.0|3-ed22f1d8-e6a2-1118-9b58-d9a8f11e445f', // provider | version | unit serial
  vatNumber: '399999999900003',
  organizationName: 'مؤسسة المثال التجارية',
  organizationUnit: 'فرع الرياض', // for a VAT group: the 10-digit TIN of the member
  invoiceTypes: 'both', // 'standard', 'simplified' or 'both'
  address: 'الرياض، طريق الملك فهد 2322',
  industry: 'Retail',
});

const zatca = new ZatcaClient({ environment: 'production' });

// 1. Compliance CSID.
const compliance = await zatca.requestComplianceCsid({ csr, otp: '123456' });

// 2. Compliance checks: one signed sample of each invoice type the unit issues.
const sample = signInvoice(sampleInvoice, { certificate: compliance.binarySecurityToken, privateKey });
const check = await zatca.checkCompliance(compliance, sample);
check.accepted; // true when ZATCA accepted it
check.validationResults.errorMessages; // [{ code, message, ... }] otherwise

// 3. Production CSID. Store its binarySecurityToken and secret with the private key.
const production = await zatca.requestProductionCsid(compliance, compliance.requestId);
```

`createCsr` sets the certificate template for the environment (`ZATCA-Code-Signing`, `PREZATCA-Code-Signing` or
`TSTZATCA-Code-Signing`) and checks the fields first: it throws `CsrValidationError` with the list of issues. Its
`warnings` point out a VAT number that looks mistyped.

## Invoice counter and previous hash

ZATCA wants all invoices and notes of a unit in one chain. Each has the next counter value (`icv`) and the hash of the
invoice before it (`pih`), without gaps, and a counter value is never used twice. `InvoiceChain` keeps both for you:

```ts
import { FileChainStore, InvoiceChain } from 'fawtara';

const signer = { certificate: production.binarySecurityToken, privateKey };
const chain = new InvoiceChain(new FileChainStore('/var/lib/my-app/pos-001')); // one folder per unit

// Once, when the unit starts. For a unit that already issued invoices, give its last one instead:
// await chain.start({ icv: 120, invoiceHash: '...' });
await chain.start();

// Then for each invoice, without `icv` and `pih`.
const invoice = await chain.sign(input, signer);
invoice.icv; // 1
```

- The whole signed invoice is saved in one step with its counter value, before you get it. After a crash, the chain goes
  on without a gap. An invoice that is not valid uses no counter value.
- If your program stopped before it kept or sent the last invoice, `(await chain.last())?.invoice` still has it. Send
  that one, and do not sign it again.
- When ZATCA rejects an invoice, sign the corrected one as a new invoice: the rejected one keeps its counter value. After
  a network error or a time-out, send the same invoice again.
- Several processes on one computer can use the same folder. When the folder is empty, `sign` throws instead of counting
  from 1 again, as in a container without a volume.
- Keep the folder where users cannot change it, and back it up. Never go on from an old copy: it would use counter
  values again.

To keep the chain in a database, write the two functions of `ChainStore`. The primary key makes sure that two computers
never get the same counter value. With PostgreSQL:

```ts
import { InvoiceChain, type ChainStore } from 'fawtara';

// CREATE TABLE invoice_chain (unit text, icv integer, entry text NOT NULL, PRIMARY KEY (unit, icv))
const postgresStore = (unit: string): ChainStore => ({
  async last() {
    const { rows } = await db.query('SELECT entry FROM invoice_chain WHERE unit = $1 ORDER BY icv DESC LIMIT 1', [unit]);
    return rows[0] && JSON.parse(rows[0].entry);
  },
  async append(entry) {
    const { rowCount } = await db.query(
      'INSERT INTO invoice_chain (unit, icv, entry) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [unit, entry.icv, JSON.stringify(entry)],
    );
    return rowCount === 1;
  },
});

const chain = new InvoiceChain(postgresStore('POS-001'));
```

## Reporting and clearance

```ts
// Simplified invoices (B2C): report within 24 hours.
const reported = await zatca.reportInvoice(production, await chain.sign(simplified, signer));
reported.accepted; // HTTP 200, or 202 = accepted with warnings
reported.status; // 'REPORTED' or 'NOT_REPORTED'

// Standard invoices (B2B): clear before sending them to the buyer.
const cleared = await zatca.clearInvoice(production, await chain.sign(standard, signer));
cleared.clearedInvoice; // the XML stamped by ZATCA: keep this one and send it to the buyer
```

Rejected invoices (HTTP 400) and duplicates (409) are returned with `accepted: false` and ZATCA's messages. Other
HTTP errors, timeouts and network failures throw `ZatcaApiError`, with `status` and the response `body`. The client
uses the global `fetch` and needs no other library; pass `fetch` in the options to use your own.

## Print an invoice

`invoiceHtml` makes a page to print, in Arabic and English, with the QR code drawn on it:

```ts
import { invoiceHtml, readQr } from 'fawtara';

// Simplified invoice: a receipt, for paper of 80 or 58 mm.
const receipt = invoiceHtml(simplified, { qr: invoice.qr });

// Standard invoice: an A4 page, with the QR code that ZATCA put in the cleared invoice.
const page = invoiceHtml(standard, { qr: readQr(cleared.clearedInvoice!)! });
```

<img src="docs/printed-invoice.png" alt="A standard invoice on an A4 page" width="560"> <img src="docs/printed-receipt.png" alt="A simplified invoice as a receipt" width="260">

- The page has the fields that Annex 2 of ZATCA's
  [e-invoicing resolution](https://zatca.gov.sa/en/E-Invoicing/Introduction/LawsAndRegulations/Documents/20230519_E-Invoicing%20Implementation%20Resolution%20English.pdf)
  wants to be visible for the kind of the invoice, with the Arabic names of the resolution.
- It is one HTML document, without scripts and without other files. Print it from a browser, or turn it into a PDF, for
  example with Puppeteer or `chrome --headless --print-to-pdf`.
- Everything visible must be in Arabic, and other languages are allowed next to it. fawtara prints your names and
  descriptions as they are, so give them in Arabic. `language: 'ar'` leaves out the English labels.
- `format` is `'a4'` or `'receipt'`, for both kinds of invoices. `logo` is the address of a picture, such as a `data:` URL.
- The QR code of another invoice is refused: another seller, another amount or, for simplified invoices, another time.
- **The page alone is not enough for the buyer of a standard invoice.** ZATCA wants you to share the cleared XML, or a
  [PDF/A-3 file with the XML inside](#pdfa-3-with-the-xml-inside).

For a layout of your own, `qrSvg` draws just the QR code, with the light border that scanners need:

```ts
import { qrSvg } from 'fawtara';

qrSvg(invoice.qr, { size: '35mm' }); // '<svg xmlns="http://www.w3.org/2000/svg" width="35mm" ...'
```

## PDF/A-3 with the XML inside

The buyer of a standard invoice gets the cleared XML, or a PDF/A-3 file with this XML inside, which people can read too. Print
the page with Chrome, and `invoicePdf` puts the XML in it:

```ts
import { writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer';
import { invoiceFileName, invoiceHtml, invoicePdf, readQr } from 'fawtara';

const xml = cleared.clearedInvoice!; // The invoice that ZATCA returned.
const browser = await puppeteer.launch();
const page = await browser.newPage();
await page.setContent(invoiceHtml(standard, { qr: readQr(xml)! }));
const printed = await page.pdf({ preferCSSPageSize: true });
await browser.close();

await writeFile(invoiceFileName(xml, 'pdf'), invoicePdf(printed, xml));
// 312345678900003_20261220T101500_STD-0001.pdf
```

- `invoicePdf` works with the PDFs of Chrome, Edge, Puppeteer, Playwright and other browsers made from Chromium. It adds what
  PDF/A-3 (level B) wants, and leaves the pages as they are. PDFs of other programs are refused.
- The computer that prints needs a font with Arabic letters, such as Noto Sans Arabic. Many servers have none, and Chrome
  prints empty boxes then: `invoicePdf` refuses such a page. It also refuses the page of another invoice, when it comes from
  `invoiceHtml`, and pictures with CMYK colors.
- `invoiceFileName` gives the name that ZATCA's XML implementation standard wants for the file of an invoice.
- Send ZATCA the XML itself, never the PDF.

## API

| Function | What it does |
| --- | --- |
| `signInvoice(input, signer, options?)` | Builds, hashes and signs the invoice and adds the QR code (Phase 2). |
| `new InvoiceChain(store)` | Keeps the counter and the previous hash of a unit: `start`, `sign`, `last`. |
| `new FileChainStore(folder)` | Keeps a chain in a folder, one file per invoice. `get(icv)` reads one. |
| `buildInvoice(input, options?)` | Builds the unsigned UBL XML and its hash. |
| `validateInvoice(input, options?)` | Returns `{ valid, issues, warnings }`. |
| `computeTotals(input, options?)` | Line totals, VAT breakdown and document totals. |
| `encodeQr(fields)` / `decodeQr(payload)` | QR TLV payload. Tags 1 to 5 are the Phase 1 QR code. |
| `invoiceHtml(input, { qr })` | The invoice as a page to print, on A4 or as a receipt. |
| `qrSvg(payload, options?)` | Draws the QR code as an SVG picture. |
| `readQr(xml)` | The QR payload in the XML of an invoice, for example of a cleared one. |
| `invoicePdf(printed, xml)` | A PDF/A-3 file from a PDF that Chrome printed, with the XML inside. |
| `invoiceFileName(xml, extension?)` | The file name that ZATCA wants for an invoice. |
| `parseCertificate(cert)` | VAT number, issuer, serial number, public key and digest of a certificate. |
| `generateKeyPair()` | New secp256k1 key pair (PEM) for your CSR. |
| `createCsr(input)` | Certificate signing request for the compliance and renewal APIs. |
| `new ZatcaClient({ environment })` | `requestComplianceCsid`, `checkCompliance`, `requestProductionCsid`, `renewProductionCsid`, `reportInvoice`, `clearInvoice`. |
| `GENESIS_PIH` | Previous invoice hash for the first invoice. |
| `EXEMPTION_REASONS`, `DISCOUNT_REASONS`, `CHARGE_REASONS` | The reason codes with their texts. |
| `CURRENCY_CODES` | The currencies an invoice can be in. |

Amounts are given as decimal strings or numbers and computed on integers (no floating point errors).
Line and category VAT are rounded half up to 2 decimals.

## Not supported yet

- Continuous supply and B2G transaction types.

Issues and pull requests are welcome.

## Development

```sh
npm install
npm run typecheck
npm test
npm run check:zatca-sdk -- --sdk path/to/sdk   # needs Java 11 to 14
npm run check:zatca-sandbox                      # calls ZATCA's developer portal with sample data
```

## License

[MIT](LICENSE) © Seif Eddine Amireche
