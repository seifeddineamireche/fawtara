import type { BuyerIdScheme, DocumentType, InvoiceKind, PaymentMeansCode, SellerIdScheme, VatCategory } from './types.js';

export const SELLER_ID_SCHEMES: readonly SellerIdScheme[] = ['CRN', 'MOM', 'MLS', '700', 'SAG', 'OTH'];
export const BUYER_ID_SCHEMES: readonly BuyerIdScheme[] = ['TIN', 'CRN', 'MOM', 'MLS', '700', 'SAG', 'NAT', 'GCC', 'IQA', 'PAS', 'OTH'];
export const PAYMENT_MEANS_CODES: readonly PaymentMeansCode[] = ['10', '30', '42', '48', '1'];

export const DOCUMENT_TYPE_CODES: Record<DocumentType, '388' | '381' | '383'> = {
  invoice: '388',
  'credit-note': '381',
  'debit-note': '383',
};

/** KSA-2 invoice transaction code (NNPNESB). Only the plain transaction type is supported in this version. */
export const TRANSACTION_CODES: Record<InvoiceKind, string> = {
  standard: '0100000',
  simplified: '0200000',
};

interface ExemptionReason {
  category: VatCategory;
  /** Official text required by BR-KSA-CL-05. Undefined when the text is free (VATEX-SA-OOS). */
  text?: string;
}

/** VAT exemption and zero-rating reason codes published by ZATCA. */
export const EXEMPTION_REASONS: Readonly<Record<string, ExemptionReason>> = {
  'VATEX-SA-29': { category: 'E', text: 'Financial services mentioned in Article 29 of the VAT Regulations' },
  'VATEX-SA-29-7': { category: 'E', text: 'Life insurance services mentioned in Article 29 of the VAT Regulations' },
  'VATEX-SA-30': { category: 'E', text: 'Real estate transactions mentioned in Article 30 of the VAT Regulations' },
  'VATEX-SA-32': { category: 'Z', text: 'Export of goods' },
  'VATEX-SA-33': { category: 'Z', text: 'Export of services' },
  'VATEX-SA-34-1': { category: 'Z', text: 'The international transport of goods' },
  'VATEX-SA-34-2': { category: 'Z', text: 'International transport of passengers' },
  'VATEX-SA-34-3': {
    category: 'Z',
    text: 'Services directly connected and incidental to a Supply of international passenger transport',
  },
  'VATEX-SA-34-4': { category: 'Z', text: 'Supply of a qualifying means of transport' },
  'VATEX-SA-34-5': {
    category: 'Z',
    text: 'Any services relating to Goods or passenger transportation, as defined in article twenty five of these Regulations',
  },
  'VATEX-SA-35': { category: 'Z', text: 'Medicines and medical equipment' },
  'VATEX-SA-36': { category: 'Z', text: 'Qualifying metals' },
  'VATEX-SA-EDU': { category: 'Z', text: 'Private education to citizen' },
  'VATEX-SA-HEA': { category: 'Z', text: 'Private healthcare to citizen' },
  'VATEX-SA-MLTRY': { category: 'Z', text: 'Supply of qualified military goods' },
  'VATEX-SA-OOS': { category: 'O' },
};

/** Previous invoice hash to use for the very first invoice of a device. */
export const GENESIS_PIH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';
