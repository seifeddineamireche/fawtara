# fawtara

[![CI](https://github.com/seifeddineamireche/fawtara/actions/workflows/ci.yml/badge.svg)](https://github.com/seifeddineamireche/fawtara/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Zero-dependency TypeScript library for **Saudi e-invoicing (ZATCA / FATOORA), Phase 1 and Phase 2**.
It builds the UBL 2.1 XML, signs it (XAdES, ECDSA secp256k1), creates the QR code and keeps the invoice hash chain.

> **Unofficial.** fawtara is not made, endorsed or certified by the Zakat, Tax and Customs Authority (ZATCA).
> As ZATCA itself states, passing its SDK checks does not mean an invoice is approved, and it does not remove
> your responsibility to meet the e-invoicing regulation. Test with the ZATCA sandbox before going live.

مكتبة TypeScript مفتوحة المصدر وبدون أي اعتماديات، لإصدار الفواتير الإلكترونية في السعودية (المرحلة الأولى والثانية):
بناء ملف UBL 2.1، والتوقيع الرقمي، ورمز QR، وسلسلة ربط الفواتير. المكتبة غير رسمية وغير تابعة لهيئة الزكاة والضريبة والجمارك.

## Checked against the official ZATCA SDK

[`scripts/zatca-sdk-check.mjs`](scripts/zatca-sdk-check.mjs) signs six sample invoices with fawtara and runs them
through the official [ZATCA SDK](https://sandbox.zatca.gov.sa/downloadSDK). Results with SDK **238-R3.4.9** on
Java 11 (Temurin 11.0.33.1): **6 of 6 invoices passed.**

| Sample | Kind | XSD | EN 16931 | KSA | QR | Signature | PIH |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `simplified-invoice` | Simplified tax invoice (B2C) | passed | passed | passed | passed | passed | passed |
| `standard-invoice` | Standard tax invoice (B2B) | passed | passed | passed | not checked | not checked | passed |
| `simplified-credit-note` | Credit note for a simplified invoice | passed | passed | passed | passed | passed | passed |
| `standard-debit-note` | Debit note for a standard invoice | passed | passed | passed | not checked | not checked | passed |
| `simplified-mixed-vat` | Standard rate, zero rated and exempt lines | passed | passed | passed | passed | passed | passed |
| `simplified-decimal-quantity` | Decimal quantity (12.5 litres) | passed | passed | passed | passed | passed | passed |

- The SDK checks the QR code and the signature of simplified invoices only.
- The KSA rules give one warning on the simplified samples, `BR-KSA-98` (report within 24 hours), because the sample
  dates are fixed.
- The invoices were signed with a throwaway self-signed test certificate, not one issued by ZATCA (see below).
- The SDK needs **Java 11 to 14** (ZATCA's readme says >= 11 and < 15). Newer Java versions have no secp256k1
  support: the SDK then logs `Curve not supported: secp256k1` and rejects every signature value.

To run the check yourself, download the SDK, then:

```sh
npm run check:zatca-sdk -- --sdk path/to/zatca-einvoicing-sdk-Java-238-R3.4.9 --java path/to/java11/bin/java
```

The sample key shipped with SDK 3.4.9 does not match its sample certificate. The script detects this and signs with
a throwaway self-signed certificate instead.

## Install

fawtara is not on npm yet. Install it from GitHub (it builds itself on install):

```sh
npm install github:seifeddineamireche/fawtara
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
invoice.qr; // base64 QR payload to print on the receipt
invoice.invoiceHash; // store it: it is the `pih` of the next invoice
invoice.totals; // { taxExclusive: '3636.50', vat: '545.48', taxInclusive: '4181.98', ... }
```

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
      vatNumber: '300000000000003',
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

## Zero rated, exempt and out of scope lines

```ts
lines: [
  { name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' },
  { name: 'خدمة مالية', quantity: 1, unitPrice: '20.00', vatCategory: 'E', exemptionReasonCode: 'VATEX-SA-29' },
];
```

For Z and E codes the official reason text is filled in for you (`EXEMPTION_REASONS` lists them).
Out of scope lines (`O`, code `VATEX-SA-OOS`) need your own `exemptionReason` and cannot be mixed with other categories.

## Validation

Every function checks the invoice first and throws `InvoiceValidationError` with the list of issues.
To check without building:

```ts
import { validateInvoice } from 'fawtara';

const { valid, issues } = validateInvoice(input);
// issues: [{ code: 'BR-KSA-37', field: 'seller.address.buildingNumber', message: 'Building number must be 4 digits.' }]
```

Issue codes are the ZATCA rule ids when the check mirrors a ZATCA rule, and `FAWTARA-*` otherwise.

## API

| Function | What it does |
| --- | --- |
| `signInvoice(input, signer, options?)` | Builds, hashes and signs the invoice and adds the QR code (Phase 2). |
| `buildInvoice(input, options?)` | Builds the unsigned UBL XML and its hash. |
| `validateInvoice(input, options?)` | Returns `{ valid, issues }`. |
| `computeTotals(input, options?)` | Line totals, VAT breakdown and document totals. |
| `encodeQr(fields)` / `decodeQr(payload)` | QR TLV payload. Tags 1 to 5 are the Phase 1 QR code. |
| `parseCertificate(cert)` | Issuer, serial number, public key and digest of a certificate. |
| `generateKeyPair()` | New secp256k1 key pair (PEM) for your CSR. |
| `GENESIS_PIH` | Previous invoice hash for the first invoice. |

Amounts are given as decimal strings or numbers and computed on integer halalas (no floating point errors).
Line and category VAT are rounded half up to 2 decimals.

## Not supported yet

- Currencies other than SAR.
- Document or line allowances and charges, prepayments.
- Export, third party, nominal, summary and self-billed invoice flags.
- Generating the CSR and calling the ZATCA onboarding, reporting and clearance APIs. For now, create the CSR
  with the ZATCA SDK (`fatoora -csr`) and send the XML from your own HTTP client.

Issues and pull requests are welcome.

## Development

```sh
npm install
npm run typecheck
npm test
npm run check:zatca-sdk -- --sdk path/to/sdk   # needs Java 11 to 14
```

## License

[MIT](LICENSE) © Seif Eddine Amireche
