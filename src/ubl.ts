import { DOCUMENT_TYPE_CODES, transactionCode } from './codes.js';
import { EXCHANGE_RATE_SCALE, formatScaled, formatScaledMinimal, MONEY_SCALE, QUANTITY_SCALE, RATE_SCALE } from './decimal.js';
import type { Address, InvoiceInput, VatCategory } from './types.js';
import type { Adjustment, Analysis, NormalizedPrepayment } from './validate.js';
import { el, text, type XmlElement, type XmlNode } from './xml.js';

export const NS = {
  invoice: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
  ext: 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
} as const;

/** Currency of the VAT return (BT-6). Must be SAR (BR-KSA-EN16931-02). */
const TAX_CURRENCY = 'SAR';

/** Nodes added when the invoice is signed. They are excluded from the invoice hash. */
export interface SignatureSlots {
  extensions: XmlNode;
  qr: XmlElement;
  signature: XmlElement;
}

function optional(name: string, value: string | undefined): XmlElement | null {
  return value !== undefined && value.trim() !== '' ? text(name, value.trim()) : null;
}

type AmountWriter = (name: string, value: bigint) => XmlElement;

function amountIn(currency: string): AmountWriter {
  return (name, value) => text(name, formatScaled(value, MONEY_SCALE), { currencyID: currency });
}

function vatScheme(): XmlElement {
  return el('cac:TaxScheme', null, text('cbc:ID', 'VAT'));
}

function postalAddress(address: Address): XmlElement {
  return el(
    'cac:PostalAddress',
    null,
    optional('cbc:StreetName', address.street),
    optional('cbc:AdditionalStreetName', address.additionalStreet),
    optional('cbc:BuildingNumber', address.buildingNumber),
    optional('cbc:PlotIdentification', address.additionalNumber),
    optional('cbc:CitySubdivisionName', address.district),
    optional('cbc:CityName', address.city),
    optional('cbc:PostalZone', address.postalCode),
    optional('cbc:CountrySubentity', address.region),
    el('cac:Country', null, text('cbc:IdentificationCode', address.countryCode)),
  );
}

function supplierParty(input: InvoiceInput): XmlElement {
  const s = input.seller;
  return el(
    'cac:AccountingSupplierParty',
    null,
    el(
      'cac:Party',
      null,
      el('cac:PartyIdentification', null, text('cbc:ID', s.id.value.trim(), { schemeID: s.id.scheme })),
      postalAddress(s.address),
      el('cac:PartyTaxScheme', null, text('cbc:CompanyID', s.vatNumber), vatScheme()),
      el('cac:PartyLegalEntity', null, text('cbc:RegistrationName', s.name.trim())),
    ),
  );
}

function customerParty(input: InvoiceInput): XmlElement {
  const b = input.buyer;
  // A field of a form that was left empty is no field.
  const name = b?.name?.trim();
  const vatNumber = b?.vatNumber?.trim();
  if (!b || (!name && !vatNumber && !b.id && !b.address)) return el('cac:AccountingCustomerParty', null);
  return el(
    'cac:AccountingCustomerParty',
    null,
    el(
      'cac:Party',
      null,
      b.id ? el('cac:PartyIdentification', null, text('cbc:ID', b.id.value.trim(), { schemeID: b.id.scheme })) : null,
      b.address ? postalAddress(b.address) : null,
      vatNumber ? el('cac:PartyTaxScheme', null, text('cbc:CompanyID', vatNumber), vatScheme()) : null,
      name ? el('cac:PartyLegalEntity', null, text('cbc:RegistrationName', name)) : null,
    ),
  );
}

/** Discount or charge of a line, or of the whole invoice when `vat` is given. */
function allowanceCharge(amount: AmountWriter, a: Adjustment, vat?: { category: VatCategory; rate: bigint }): XmlElement {
  return el(
    'cac:AllowanceCharge',
    null,
    text('cbc:ChargeIndicator', String(a.charge)),
    optional('cbc:AllowanceChargeReasonCode', a.reasonCode),
    text('cbc:AllowanceChargeReason', a.reason),
    a.percentage ? text('cbc:MultiplierFactorNumeric', formatScaled(a.percentage.percent, RATE_SCALE)) : null,
    amount('cbc:Amount', a.amount),
    a.percentage ? amount('cbc:BaseAmount', a.percentage.base) : null,
    vat
      ? el('cac:TaxCategory', null, text('cbc:ID', vat.category), text('cbc:Percent', formatScaled(vat.rate, RATE_SCALE)), vatScheme())
      : null,
  );
}

/**
 * The extra invoice line that deducts a prepayment (XML implementation standard, 9.5). The line itself is worth zero.
 * The amounts to deduct are in the subtotal of its TaxTotal.
 */
function prepaymentLine(amount: AmountWriter, p: NormalizedPrepayment, id: number): XmlElement {
  const rate = formatScaled(p.rate, RATE_SCALE);
  return el(
    'cac:InvoiceLine',
    null,
    text('cbc:ID', String(id)),
    text('cbc:InvoicedQuantity', '0.00', { unitCode: 'PCE' }),
    amount('cbc:LineExtensionAmount', 0n),
    el(
      'cac:DocumentReference',
      null,
      text('cbc:ID', p.number),
      optional('cbc:UUID', p.uuid),
      text('cbc:IssueDate', p.issueDate),
      text('cbc:IssueTime', p.issueTime),
      text('cbc:DocumentTypeCode', DOCUMENT_TYPE_CODES.prepayment),
    ),
    el(
      'cac:TaxTotal',
      null,
      amount('cbc:TaxAmount', 0n),
      amount('cbc:RoundingAmount', 0n),
      el(
        'cac:TaxSubtotal',
        null,
        amount('cbc:TaxableAmount', p.taxable),
        amount('cbc:TaxAmount', p.tax),
        el(
          'cac:TaxCategory',
          null,
          text('cbc:ID', p.category),
          text('cbc:Percent', rate),
          optional('cbc:TaxExemptionReasonCode', p.exemptionReasonCode),
          optional('cbc:TaxExemptionReason', p.exemptionReason),
          vatScheme(),
        ),
      ),
    ),
    el(
      'cac:Item',
      null,
      text('cbc:Name', 'Prepayment adjustment'),
      el('cac:ClassifiedTaxCategory', null, text('cbc:ID', p.category), text('cbc:Percent', rate), vatScheme()),
    ),
    el('cac:Price', null, amount('cbc:PriceAmount', 0n)),
  );
}

/**
 * Builds the UBL 2.1 invoice tree. When `slots` is given, the signature block, the QR reference and
 * the cac:Signature element are placed where ZATCA expects them.
 */
export function buildInvoiceTree(input: InvoiceInput, a: Analysis, uuid: string, slots?: SignatureSlots): XmlElement {
  const type = input.type ?? 'invoice';
  const rate = (v: bigint) => formatScaled(v, RATE_SCALE);
  const amount = amountIn(a.currency);
  const isNote = type === 'credit-note' || type === 'debit-note';

  return el(
    'Invoice',
    { xmlns: NS.invoice, 'xmlns:cac': NS.cac, 'xmlns:cbc': NS.cbc, 'xmlns:ext': NS.ext },
    slots?.extensions,
    text('cbc:ProfileID', 'reporting:1.0'),
    text('cbc:ID', input.number.trim()),
    text('cbc:UUID', uuid),
    text('cbc:IssueDate', input.issueDate),
    text('cbc:IssueTime', input.issueTime),
    text('cbc:InvoiceTypeCode', DOCUMENT_TYPE_CODES[type], { name: transactionCode(input.kind, input.transaction) }),
    optional('cbc:Note', input.note),
    text('cbc:DocumentCurrencyCode', a.currency),
    text('cbc:TaxCurrencyCode', TAX_CURRENCY),
    isNote && input.billingReference
      ? el('cac:BillingReference', null, el('cac:InvoiceDocumentReference', null, text('cbc:ID', input.billingReference.trim())))
      : null,
    el('cac:AdditionalDocumentReference', null, text('cbc:ID', 'ICV'), text('cbc:UUID', String(input.icv))),
    el(
      'cac:AdditionalDocumentReference',
      null,
      text('cbc:ID', 'PIH'),
      el('cac:Attachment', null, text('cbc:EmbeddedDocumentBinaryObject', input.pih, { mimeCode: 'text/plain' })),
    ),
    slots?.qr,
    slots?.signature,
    supplierParty(input),
    customerParty(input),
    input.supplyDate
      ? el('cac:Delivery', null, text('cbc:ActualDeliveryDate', input.supplyDate), optional('cbc:LatestDeliveryDate', input.supplyEndDate))
      : null,
    input.paymentMeansCode || (isNote && input.noteReason)
      ? el(
          'cac:PaymentMeans',
          null,
          text('cbc:PaymentMeansCode', input.paymentMeansCode ?? '1'),
          isNote ? optional('cbc:InstructionNote', input.noteReason) : null,
        )
      : null,
    ...a.adjustments.map((adjustment) => allowanceCharge(amount, adjustment, adjustment)),
    a.exchangeRate !== null
      ? el(
          'cac:TaxExchangeRate',
          null,
          text('cbc:SourceCurrencyCode', a.currency),
          text('cbc:TargetCurrencyCode', TAX_CURRENCY),
          text('cbc:CalculationRate', formatScaledMinimal(a.exchangeRate, EXCHANGE_RATE_SCALE)),
        )
      : null,
    // The VAT total in riyals (BT-111) has no subtotals. The one in the currency of the invoice (BT-110) has them.
    el('cac:TaxTotal', null, amountIn(TAX_CURRENCY)('cbc:TaxAmount', a.vatInSar)),
    el(
      'cac:TaxTotal',
      null,
      amount('cbc:TaxAmount', a.vat),
      ...a.breakdown.map((b) =>
        el(
          'cac:TaxSubtotal',
          null,
          amount('cbc:TaxableAmount', b.taxable),
          amount('cbc:TaxAmount', b.tax),
          el(
            'cac:TaxCategory',
            null,
            text('cbc:ID', b.category),
            text('cbc:Percent', rate(b.rate)),
            optional('cbc:TaxExemptionReasonCode', b.exemptionReasonCode),
            optional('cbc:TaxExemptionReason', b.exemptionReason),
            vatScheme(),
          ),
        ),
      ),
    ),
    el(
      'cac:LegalMonetaryTotal',
      null,
      amount('cbc:LineExtensionAmount', a.lineExtension),
      amount('cbc:TaxExclusiveAmount', a.taxExclusive),
      amount('cbc:TaxInclusiveAmount', a.taxExclusive + a.vat),
      a.adjustments.some((x) => !x.charge) ? amount('cbc:AllowanceTotalAmount', a.discounts) : null,
      a.adjustments.some((x) => x.charge) ? amount('cbc:ChargeTotalAmount', a.charges) : null,
      a.prepayments.length > 0 ? amount('cbc:PrepaidAmount', a.prepaid) : null,
      amount('cbc:PayableAmount', a.taxExclusive + a.vat - a.prepaid),
    ),
    ...a.lines.map((line, i) =>
      el(
        'cac:InvoiceLine',
        null,
        text('cbc:ID', String(i + 1)),
        text('cbc:InvoicedQuantity', formatScaledMinimal(line.quantity, QUANTITY_SCALE), { unitCode: line.unitCode }),
        amount('cbc:LineExtensionAmount', line.net),
        ...line.adjustments.map((adjustment) => allowanceCharge(amount, adjustment)),
        el('cac:TaxTotal', null, amount('cbc:TaxAmount', line.vat), amount('cbc:RoundingAmount', line.total)),
        el(
          'cac:Item',
          null,
          text('cbc:Name', line.name.trim()),
          el('cac:ClassifiedTaxCategory', null, text('cbc:ID', line.category), text('cbc:Percent', rate(line.rate)), vatScheme()),
        ),
        el('cac:Price', null, amount('cbc:PriceAmount', line.unitPrice)),
      ),
    ),
    ...a.prepayments.map((prepayment, i) => prepaymentLine(amount, prepayment, a.lines.length + i + 1)),
  );
}
