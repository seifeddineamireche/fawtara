# Changelog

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
