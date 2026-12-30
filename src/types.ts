/** A decimal value. Strings are recommended for money ("12.50"); numbers are accepted. */
export type Decimal = number | string;

/** `standard` = tax invoice (B2B, cleared by ZATCA). `simplified` = simplified tax invoice (B2C, reported). */
export type InvoiceKind = 'standard' | 'simplified';

/** 388 = invoice, 386 = prepayment invoice, 381 = credit note, 383 = debit note. */
export type DocumentType = 'invoice' | 'prepayment' | 'credit-note' | 'debit-note';

/** VAT category: S = standard rate, Z = zero rated, E = exempt, O = out of scope. */
export type VatCategory = 'S' | 'Z' | 'E' | 'O';

/** Seller identification schemes accepted by ZATCA (BR-KSA-08). */
export type SellerIdScheme = 'CRN' | 'MOM' | 'MLS' | '700' | 'SAG' | 'OTH';

/** Buyer identification schemes accepted by ZATCA (BR-KSA-14). */
export type BuyerIdScheme = 'TIN' | 'CRN' | 'MOM' | 'MLS' | '700' | 'SAG' | 'NAT' | 'GCC' | 'IQA' | 'PAS' | 'OTH';

/** Payment means codes accepted by ZATCA (BR-KSA-16): 10 cash, 30 credit, 42 bank account, 48 bank card, 1 not defined. */
export type PaymentMeansCode = '10' | '30' | '42' | '48' | '1';

export interface Address {
  /** Street name (BT-35 / BT-50). */
  street?: string;
  /** Additional street name (BT-36 / BT-51). */
  additionalStreet?: string;
  /** Building number, 4 digits for Saudi addresses (KSA-17). */
  buildingNumber?: string;
  /** Additional number of the Saudi national address, 4 digits (KSA-23 / KSA-19). */
  additionalNumber?: string;
  /** District / neighborhood (KSA-3 / KSA-4). */
  district?: string;
  /** City (BT-37 / BT-52). */
  city?: string;
  /** Postal code, 5 digits for Saudi addresses (BT-38 / BT-53). */
  postalCode?: string;
  /** Region / province (BT-39 / BT-54). */
  region?: string;
  /** ISO 3166-1 alpha-2 country code (BT-40 / BT-55). */
  countryCode: string;
}

export interface Seller {
  /** Registered name (BT-27). */
  name: string;
  /** VAT registration number: 15 digits, starts and ends with 3 (BT-31). */
  vatNumber: string;
  /** Other seller identification, for example the commercial registration number (BT-29). */
  id: { scheme: SellerIdScheme; value: string };
  /** Saudi national address of the seller. */
  address: Address;
}

export interface Buyer {
  /** Registered name (BT-44). Required for standard invoices. */
  name?: string;
  /** VAT registration number (BT-48). */
  vatNumber?: string;
  /** Other buyer identification (BT-46). */
  id?: { scheme: BuyerIdScheme; value: string };
  /** Postal address. Required for standard invoices. */
  address?: Address;
}

/** A discount (UBL "allowance"). Give either `amount` or `percent`. */
export interface DiscountInput {
  /** Amount excluding VAT, up to 2 decimals. */
  amount?: Decimal;
  /** Percentage from 0 to 100, up to 2 decimals. */
  percent?: Decimal;
  /** Why the discount is given. Defaults to the name of `reasonCode`, or to "Discount". */
  reason?: string;
  /** UNTDID 5189 code, for example "95" (discount). See DISCOUNT_REASONS. */
  reasonCode?: string;
}

/** A charge such as delivery. Give either `amount` or `percent`. */
export interface ChargeInput {
  /** Amount excluding VAT, up to 2 decimals. */
  amount?: Decimal;
  /** Percentage from 0 to 100, up to 2 decimals. */
  percent?: Decimal;
  /** UNTDID 7161 code, for example "DL" (delivery) or "PC" (packing). Required by ZATCA. See CHARGE_REASONS. */
  reasonCode: string;
  /** What the charge is for. Defaults to the name of `reasonCode`. */
  reason?: string;
}

/**
 * Chooses the lines that a discount or charge on the whole invoice belongs to. Not needed when all lines have the
 * same VAT category and rate.
 */
export interface VatSelection {
  /** VAT category of the discount or charge (BT-95 / BT-102). */
  vatCategory?: VatCategory;
  /** VAT rate in percent (BT-96 / BT-103). */
  vatRate?: Decimal;
}

/** Discount on the whole invoice (BG-20). A percentage is taken from the sum of the line net amounts. */
export interface InvoiceDiscountInput extends DiscountInput, VatSelection {}

/** Charge on the whole invoice (BG-21). A percentage is taken from the sum of the line net amounts. */
export interface InvoiceChargeInput extends ChargeInput, VatSelection {}

/** Special transaction types of the invoice transaction code (KSA-2). All are false by default. */
export interface TransactionTypes {
  /** The invoice is issued by a third party on behalf of the seller. */
  thirdParty?: boolean;
  /** Nominal supply, for example a gift. */
  nominal?: boolean;
  /** Export invoice. The buyer VAT number must be left out. */
  export?: boolean;
  /** Summary invoice for the supplies of a period, from `supplyDate` to `supplyEndDate`. */
  summary?: boolean;
  /** The buyer issues the invoice. Only for standard invoices, and not for exports. */
  selfBilled?: boolean;
}

export interface InvoiceLineInput {
  /** Item name (BT-153). */
  name: string;
  /** Invoiced quantity (BT-129), positive, up to 6 decimals. */
  quantity: Decimal;
  /** Item net price excluding VAT (BT-146), up to 2 decimals. */
  unitPrice: Decimal;
  /** Unit of measure code (UN/ECE rec 20). Defaults to "PCE". */
  unitCode?: string;
  /** VAT category. Defaults to "S". */
  vatCategory?: VatCategory;
  /** VAT rate in percent: 15 (the default) or 5 for category S, and 0 otherwise. */
  vatRate?: Decimal;
  /** Discounts on this line (BG-27). A percentage is taken from quantity × unit price. */
  discounts?: DiscountInput[];
  /** Charges on this line (BG-28). A percentage is taken from quantity × unit price. */
  charges?: ChargeInput[];
  /** VATEX exemption reason code, required for categories Z, E and O. Example: "VATEX-SA-32". */
  exemptionReasonCode?: string;
  /** Exemption reason text, required for categories Z, E and O. */
  exemptionReason?: string;
}

/**
 * An amount paid in advance and already invoiced with a prepayment invoice, to deduct from this invoice. When the
 * prepayment invoice has several VAT categories or rates, give one entry for each of them.
 */
export interface PrepaymentInput {
  /** Number of the prepayment invoice (KSA-26). */
  number: string;
  /** UUID of the prepayment invoice (KSA-27). Optional, but ZATCA says it will be required later. */
  uuid?: string;
  /** Issue date of the prepayment invoice, YYYY-MM-DD (KSA-28). */
  issueDate: string;
  /** Issue time of the prepayment invoice, HH:MM:SS (KSA-29). */
  issueTime: string;
  /** Amount to deduct, excluding VAT, up to 2 decimals (KSA-31). It can be a part of the prepayment. */
  taxableAmount: Decimal;
  /** VAT category of the prepayment (KSA-33). Defaults to "S". */
  vatCategory?: VatCategory;
  /** VAT rate of the prepayment in percent (KSA-34): 15 (the default) or 5 for category S, and 0 otherwise. */
  vatRate?: Decimal;
  /** VATEX exemption reason code, required for categories Z, E and O (KSA-41). */
  exemptionReasonCode?: string;
  /** Exemption reason text (KSA-42). Filled in for the codes of categories Z and E. */
  exemptionReason?: string;
}

export interface InvoiceInput {
  kind: InvoiceKind;
  /** Defaults to "invoice". Use "prepayment" for the invoice of a payment received in advance. */
  type?: DocumentType;
  /** Export, summary, nominal, third party or self-billed invoice (KSA-2). */
  transaction?: TransactionTypes;
  /** Invoice number (BT-1). */
  number: string;
  /** Invoice UUID (KSA-1). Generated when omitted. */
  uuid?: string;
  /** Issue date, YYYY-MM-DD (BT-2). */
  issueDate: string;
  /** Issue time, HH:MM:SS (KSA-25). */
  issueTime: string;
  /** Invoice counter value of the issuing device (KSA-16). */
  icv: number;
  /** Previous invoice hash, base64 (KSA-13). Use GENESIS_PIH for the first invoice. */
  pih: string;
  /**
   * ISO 4217 code of the currency of all amounts in this input, for example "USD" (BT-5). Defaults to "SAR". ZATCA
   * accepts at most 2 decimals in every currency, also in those with 3, such as the Kuwaiti dinar.
   */
  currency?: string;
  /**
   * How many riyals one unit of `currency` is worth, for example "3.75" for US dollars, up to 10 decimals (KSA-39).
   * Required when the currency is not "SAR": the VAT total is also stated in riyals. The VAT regulations ask for the
   * daily rate of the Saudi Central Bank on the date the tax becomes due.
   */
  exchangeRate?: Decimal;
  seller: Seller;
  buyer?: Buyer;
  lines: InvoiceLineInput[];
  /** Discounts on the whole invoice (BG-20), for example a coupon. */
  discounts?: InvoiceDiscountInput[];
  /** Charges on the whole invoice (BG-21), for example delivery. */
  charges?: InvoiceChargeInput[];
  /** Prepayments to deduct from the amount due. Only for the type "invoice". */
  prepayments?: PrepaymentInput[];
  /** Supply date, YYYY-MM-DD (KSA-5). Required for standard tax invoices, but not for prepayment invoices. */
  supplyDate?: string;
  /** Supply end date, YYYY-MM-DD (KSA-24). */
  supplyEndDate?: string;
  /** Payment means code (BT-81). Required for standard invoices. */
  paymentMeansCode?: PaymentMeansCode;
  /** Number of the original invoice, required for credit and debit notes (BT-25). */
  billingReference?: string;
  /** Reason for issuing a credit or debit note (KSA-10). */
  noteReason?: string;
  /** Free text note (BT-22). */
  note?: string;
}

export interface ValidationIssue {
  /** ZATCA rule id when the check mirrors a ZATCA rule (for example "BR-KSA-37"), otherwise a FAWTARA-* id. */
  code: string;
  /** Path of the input field, for example "seller.address.buildingNumber". */
  field: string;
  message: string;
}

export interface ValidationResult {
  /** False when there are issues. Warnings do not count. */
  valid: boolean;
  /** Reasons to refuse the invoice. */
  issues: ValidationIssue[];
  /**
   * What ZATCA accepts but warns about, for example a commercial registration number with a missing digit, and VAT
   * numbers and TINs that look mistyped (FAWTARA-VAT-NUMBER).
   */
  warnings: ValidationIssue[];
}

export interface ValidateOptions {
  /** Clock used for the checks of the issue date: not in the future, and reported within 24 hours. Defaults to now. */
  now?: Date;
}

export interface LineTotals {
  /** Sum of the discounts on the line (BT-136). */
  discounts: string;
  /** Sum of the charges on the line (BT-141). */
  charges: string;
  /** Line net amount, after its discounts and charges (BT-131). */
  net: string;
  /** Line VAT amount (KSA-11). */
  vat: string;
  /** Line amount including VAT (KSA-12). */
  total: string;
}

export interface PrepaymentTotals {
  /** Deducted amount without VAT (KSA-31). */
  net: string;
  /** VAT of the deducted amount (KSA-32). */
  vat: string;
  /** Deducted amount including VAT. */
  total: string;
}

export interface VatBreakdown {
  category: VatCategory;
  rate: string;
  taxableAmount: string;
  taxAmount: string;
  exemptionReasonCode?: string;
  exemptionReason?: string;
}

export interface InvoiceTotals {
  /** Currency of all amounts, except `vatInSar` (BT-5). */
  currency: string;
  /** Sum of line net amounts (BT-106). */
  lineExtension: string;
  /** Sum of the discounts on the whole invoice (BT-107). Discounts on lines are already in the line net amounts. */
  discounts: string;
  /** Sum of the charges on the whole invoice (BT-108). Charges on lines are already in the line net amounts. */
  charges: string;
  /** Total without VAT, after discounts and charges (BT-109). */
  taxExclusive: string;
  /** Total VAT (BT-110). */
  vat: string;
  /** Total VAT in riyals (BT-111): `vat` × `exchangeRate`. The same as `vat` for an invoice in riyals. */
  vatInSar: string;
  /** Total with VAT (BT-112). */
  taxInclusive: string;
  /** Sum of the prepayments, including VAT (BT-113). */
  prepaid: string;
  /** Amount due, after the prepayments (BT-115). Negative when more was prepaid than this invoice is worth. */
  payable: string;
  lines: LineTotals[];
  prepayments: PrepaymentTotals[];
  breakdown: VatBreakdown[];
}

export interface Signer {
  /** ZATCA-issued certificate: PEM, base64 DER, or the base64 `binarySecurityToken` returned by the ZATCA API. */
  certificate: string;
  /** EC secp256k1 private key: PEM (SEC1 or PKCS#8) or base64 DER. */
  privateKey: string;
}

export interface BuildOptions extends ValidateOptions {}

export interface SignOptions extends ValidateOptions {
  /** Signing time written to the XAdES properties. Defaults to now. */
  signingTime?: Date;
}

export interface BuiltInvoice {
  /** UBL 2.1 XML without signature and QR code. */
  xml: string;
  /** Invoice hash (base64 SHA-256). Use it as the PIH of the next invoice. */
  invoiceHash: string;
  uuid: string;
  totals: InvoiceTotals;
  /** What ZATCA is expected to warn about, and more. The same as `warnings` of `validateInvoice`. */
  warnings: ValidationIssue[];
}

export interface SignedInvoice extends BuiltInvoice {
  /** Signed UBL 2.1 XML with the XAdES signature and the QR code. */
  xml: string;
  /**
   * The same as `warnings` of `validateInvoice`, and FAWTARA-CERTIFICATE-VAT when the certificate is for another VAT
   * number: ZATCA refuses such an invoice.
   */
  warnings: ValidationIssue[];
  /** ECDSA signature of the invoice hash, base64 DER. */
  signature: string;
  /** QR code payload, base64 TLV. */
  qr: string;
}
