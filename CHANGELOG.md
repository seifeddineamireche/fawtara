# Changelog

## Unreleased

- Out of scope lines with different reasons in one invoice are refused. Only the first reason was written to the XML.
- A buyer name or VAT number of only spaces counts as empty. A standard invoice with such a VAT number, and no other
  identification of the buyer, passed the checks, and the XML had empty elements.

## 0.10.0

- `invoicePdf` turns a PDF that Chrome, Edge, Puppeteer or Playwright printed into a PDF/A-3 file with the XML of the invoice
  inside: one of the two ways in which the buyer of a standard invoice may get it. It refuses pages with letters that had no
  font, and pages of another invoice.
- `invoiceFileName` gives the file name that ZATCA's XML implementation standard wants.
- The XML of invoices does not change.

## 0.9.0

- `invoiceHtml` makes a page to print from an invoice, on A4 or as a receipt for paper of 80 or 58 mm, in Arabic and
  English or in Arabic only. It has the fields that Annex 2 of ZATCA's e-invoicing resolution wants to be visible, and
  refuses the QR code of another invoice.
- `qrSvg` draws a QR code as an SVG picture, and `readQr` reads the QR code from the XML of an invoice, such as the one that
  ZATCA returns after clearance.
- `EXEMPTION_REASONS` has the official Arabic texts too, as `arabicText`.
- The XML of invoices does not change.

## 0.8.0

- New warning `FAWTARA-CERTIFICATE-VAT`: `signInvoice` says when the certificate is for another VAT number than the seller's.
  ZATCA refuses such an invoice. For self-billed invoices, the certificate may also be the buyer's.
- `parseCertificate` returns the `vatNumber` in the certificate.
- `FAWTARA-VAT-NUMBER` also covers the TIN of the buyer, and the VAT number and the TIN that `createCsr` gets: a `Csr` has
  `warnings` now.
- The XML of invoices does not change.

## 0.7.0

- `InvoiceChain` keeps the invoice counter and the previous invoice hash of a unit. It saves each signed invoice in one
  step with its counter value, so that a crash leaves no gap and no counter value is used twice.
- `FileChainStore` keeps a chain in a folder, which several processes can use at the same time. `ChainStore` has two
  functions, to keep it in a database instead.

## 0.6.0

- Invoices in another currency: `currency` takes the ISO 4217 codes that ZATCA accepts (`CURRENCY_CODES`), and
  `exchangeRate` is the value of one unit in riyals. The XML states the rate and the VAT total in riyals. `computeTotals`
  returns `currency` and `vatInSar`. The XML of invoices in riyals does not change.
- An unknown currency has the code `BR-CL-04` now, instead of `FAWTARA-CURRENCY`.
- New warnings: `FAWTARA-VAT-NUMBER` for a VAT number with a wrong check digit, and `BR-KSA-97` for a VAT total that is the
  same in riyals as in the other currency.
- The check with ZATCA's SDK has four new samples in dollars and euros.

## 0.5.0

- Prepayments: invoices of the type `prepayment` (386) for a payment received in advance, and `prepayments` to deduct them
  from a later invoice. `computeTotals` returns them as `prepayments` and `prepaid`, and `payable` is what is left to pay.
  The total in the QR code is the amount that is left to pay, as ZATCA's SDK asks. The XML of invoices without prepayments
  does not change.
- The check with ZATCA's SDK also runs on Java 15 and later, and has four new samples with prepayments.
- A line with an unknown VAT category gets one issue (`BR-CL-18`) instead of several that only follow from it.

## 0.4.0

- `validateInvoice`, `buildInvoice` and `signInvoice` return `warnings`: what ZATCA accepts but warns about, such as a
  commercial registration number with a missing digit, a simplified invoice older than 24 hours or a text that is too long.
- A discount or charge reason of more than 1000 characters is a warning now, as it is for ZATCA. It was refused before.
- A billing reference of more than 5000 characters is refused (`BR-KSA-F-06-C22`). ZATCA rejects such invoices.
- A buyer name of spaces only counts as missing where the name is required on a simplified invoice.

## 0.3.0

- Discounts and charges on a line and on the whole invoice, as an amount or a percentage, with their reason codes
  (`DISCOUNT_REASONS`, `CHARGE_REASONS`). `computeTotals` returns them as `discounts` and `charges`, in the totals and in
  each line. The XML of invoices without them does not change.
- `transaction`: export, summary, nominal, third party and self-billed invoices.
- A standard VAT rate other than 15 or 5 is refused (`BR-KSA-84`). ZATCA rejects such invoices.

## 0.2.1

First release on npm. The library itself is the same as in 0.2.0.

- Packaging: no `prepare` script any more. npm 11 listed it as an install script to approve, and refused to install
  fawtara straight from git because of it.

## 0.2.0

- `createCsr`: certificate signing request for the ZATCA compliance and renewal APIs, with the template name of each
  environment and checks of the CSR fields (`CsrValidationError`).
- `ZatcaClient`: compliance CSID, compliance checks, production CSID and its renewal, reporting and clearance.
  Uses the global `fetch`; rejected invoices are returned with ZATCA's messages, other failures throw `ZatcaApiError`.
- `npm run check:zatca-sandbox` runs the whole onboarding flow against ZATCA's developer portal with sample data.
- Fix: the QR code timestamp (tag 3) no longer ends with `Z`. It is the invoice's local issue date and time, as in
  ZATCA's samples; the ZATCA API warned `invoiceTimeStamp_QRCODE_INVALID` (KSA-25).

## 0.1.0

First release.

- Build UBL 2.1 XML for standard (B2B) and simplified (B2C) tax invoices, credit notes and debit notes.
- Phase 2 signing: invoice hash, ECDSA secp256k1 signature, XAdES signed properties and the `cac:Signature` block.
- Phase 1 and Phase 2 QR codes (TLV tags 1 to 9), with a decoder.
- Invoice counter (ICV) and previous invoice hash (PIH) chain.
- Totals with half-up rounding on integer halalas, per-category VAT breakdown, exemption reason codes with the official texts.
- Validation of more than 40 ZATCA rules before building, with the ZATCA rule id in every issue.
- Accepts the certificate as PEM, base64 DER, or the `binarySecurityToken` returned by the ZATCA API.
- `npm run check:zatca-sdk` signs sample invoices and validates them with the official ZATCA SDK.
