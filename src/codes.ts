import type {
  BuyerIdScheme,
  DocumentType,
  InvoiceKind,
  PaymentMeansCode,
  SellerIdScheme,
  TransactionTypes,
  VatCategory,
} from './types.js';

export const SELLER_ID_SCHEMES: readonly SellerIdScheme[] = ['CRN', 'MOM', 'MLS', '700', 'SAG', 'OTH'];
export const BUYER_ID_SCHEMES: readonly BuyerIdScheme[] = ['TIN', 'CRN', 'MOM', 'MLS', '700', 'SAG', 'NAT', 'GCC', 'IQA', 'PAS', 'OTH'];
export const PAYMENT_MEANS_CODES: readonly PaymentMeansCode[] = ['10', '30', '42', '48', '1'];

/**
 * Currencies of an invoice: the ISO 4217 codes of national currencies that ZATCA accepts. The list in SDK 238-R3.4.9 has
 * no codes that came after 2017 (MRU, SLE, STN, VES, XCG, ZWG), and still has some that are no longer in use.
 */
export const CURRENCY_CODES: ReadonlySet<string> = new Set(
  (
    'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY ' +
    'COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ' +
    'ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK ' +
    'MNT MOP MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR ' +
    'SBD SCR SDG SEK SGD SHP SOS SRD SSP SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VND VUV ' +
    'WST XAF XCD XOF XPF YER ZAR ZMW'
  ).split(' '),
);

export const DOCUMENT_TYPE_CODES: Record<DocumentType, '388' | '386' | '381' | '383'> = {
  invoice: '388',
  prepayment: '386',
  'credit-note': '381',
  'debit-note': '383',
};

/** Positions 3 to 7 of the invoice transaction code. */
export const TRANSACTION_TYPES: ReadonlyArray<keyof TransactionTypes> = ['thirdParty', 'nominal', 'export', 'summary', 'selfBilled'];

/** KSA-2 invoice transaction code (NNPNESB). */
export function transactionCode(kind: InvoiceKind, types: TransactionTypes = {}): string {
  return `${kind === 'standard' ? '01' : '02'}${TRANSACTION_TYPES.map((t) => (types[t] ? '1' : '0')).join('')}`;
}

/** Discount reason codes (UNTDID 5189, the values EN 16931 allows) and their names. */
export const DISCOUNT_REASONS: Readonly<Record<string, string>> = {
  '41': 'Bonus for works ahead of schedule',
  '42': 'Other bonus',
  '60': "Manufacturer's consumer discount",
  '62': 'Due to military status',
  '63': 'Due to work accident',
  '64': 'Special agreement',
  '65': 'Production error discount',
  '66': 'New outlet discount',
  '67': 'Sample discount',
  '68': 'End-of-range discount',
  '70': 'Incoterm discount',
  '71': 'Point of sales threshold allowance',
  '88': 'Material surcharge/deduction',
  '95': 'Discount',
  '100': 'Special rebate',
  '102': 'Fixed long term',
  '103': 'Temporary',
  '104': 'Standard',
  '105': 'Yearly turnover',
};

/** Charge reason codes (UNTDID 7161, the values ZATCA's rule BR-KSA-CL-06 accepts) and their names. */
export const CHARGE_REASONS: Readonly<Record<string, string>> = {
  AA: 'Advertising',
  AAA: 'Telecommunication',
  AAC: 'Technical modification',
  AAD: 'Job-order production',
  AAE: 'Outlays',
  AAF: 'Off-premises',
  AAH: 'Additional processing',
  AAI: 'Attesting',
  AAS: 'Acceptance',
  AAT: 'Rush delivery',
  AAV: 'Special construction',
  AAY: 'Airport facilities',
  AAZ: 'Concession',
  ABA: 'Compulsory storage',
  ABB: 'Fuel removal',
  ABC: 'Into plane',
  ABD: 'Overtime',
  ABF: 'Tooling',
  ABK: 'Miscellaneous',
  ABL: 'Additional packaging',
  ABN: 'Dunnage',
  ABR: 'Containerisation',
  ABS: 'Carton packing',
  ABT: 'Hessian wrapped',
  ABU: 'Polyethylene wrap packing',
  ACF: 'Miscellaneous treatment',
  ACG: 'Enamelling treatment',
  ACH: 'Heat treatment',
  ACI: 'Plating treatment',
  ACJ: 'Painting',
  ACK: 'Polishing',
  ACL: 'Priming',
  ACM: 'Preservation treatment',
  ACS: 'Fitting',
  ADC: 'Consolidation',
  ADE: 'Bill of lading',
  ADJ: 'Airbag',
  ADK: 'Transfer',
  ADL: 'Slipsheet',
  ADM: 'Binding',
  ADN: 'Repair or replacement of broken returnable package',
  ADO: 'Efficient logistics',
  ADP: 'Merchandising',
  ADQ: 'Product mix',
  ADR: 'Other services',
  ADT: 'Pick-up',
  ADW: 'Chronic illness',
  ADY: 'New product introduction',
  ADZ: 'Direct delivery',
  AEA: 'Diversion',
  AEB: 'Disconnect',
  AEC: 'Distribution',
  AED: 'Handling of hazardous cargo',
  AEF: 'Rents and leases',
  AEH: 'Location differential',
  AEI: 'Aircraft refueling',
  AEJ: 'Fuel shipped into storage',
  AEK: 'Cash on delivery',
  AEL: 'Small order processing service',
  AEM: 'Clerical or administrative services',
  AEN: 'Guarantee',
  AEO: 'Collection and recycling',
  AEP: 'Copyright fee collection',
  AES: 'Veterinary inspection service',
  AET: 'Pensioner service',
  AEU: 'Medicine free pass holder',
  AEV: 'Environmental protection service',
  AEW: 'Environmental clean-up service',
  AEX: 'National cheque processing service outside account area',
  AEY: 'National payment service outside account area',
  AEZ: 'National payment service within account area',
  AJ: 'Adjustments',
  AU: 'Authentication',
  CA: 'Cataloguing',
  CAB: 'Cartage',
  CAD: 'Certification',
  CAE: 'Certificate of conformance',
  CAF: 'Certificate of origin',
  CAI: 'Cutting',
  CAJ: 'Consular service',
  CAK: 'Customer collection',
  CAL: 'Payroll payment service',
  CAM: 'Cash transportation',
  CAN: 'Home banking service',
  CAO: 'Bilateral agreement service',
  CAP: 'Insurance brokerage service',
  CAQ: 'Cheque generation',
  CAR: 'Preferential merchandising location',
  CAS: 'Crane',
  CAT: 'Special colour service',
  CAU: 'Sorting',
  CAV: 'Battery collection and recycling',
  CAW: 'Product take back fee',
  CD: 'Car loading',
  CG: 'Cleaning',
  CS: 'Cigarette stamping',
  CT: 'Count and recount',
  DAB: 'Layout/design',
  DAD: 'Driver assigned unloading',
  DL: 'Delivery',
  EG: 'Engraving',
  EP: 'Expediting',
  ER: 'Exchange rate guarantee',
  FAA: 'Fabrication',
  FAB: 'Freight equalization',
  FAC: 'Freight extraordinary handling',
  FC: 'Freight service',
  FH: 'Filling/handling',
  FI: 'Financing',
  GAA: 'Grinding',
  HAA: 'Hose',
  HD: 'Handling',
  HH: 'Hoisting and hauling',
  IAA: 'Installation',
  ID: 'Inside delivery',
  IF: 'Inspection',
  IR: 'Installation and training',
  IS: 'Invoicing',
  KO: 'Koshering',
  L1: 'Carrier count',
  LA: 'Labelling',
  LAA: 'Labour',
  LAB: 'Repair and return',
  LF: 'Legalisation',
  MAE: 'Mounting',
  MI: 'Mail invoice',
  ML: 'Mail invoice to each location',
  NAA: 'Non-returnable containers',
  OA: 'Outside cable connectors',
  PA: 'Invoice with shipment',
  PAA: 'Phosphatizing (steel treatment)',
  PC: 'Packing',
  PL: 'Palletizing',
  RAB: 'Repacking',
  RAC: 'Repair',
  RAD: 'Returnable container',
  RAF: 'Restocking',
  RE: 'Re-delivery',
  RF: 'Refurbishing',
  RH: 'Rail wagon hire',
  RV: 'Loading',
  SA: 'Salvaging',
  SAA: 'Shipping and handling',
  SAD: 'Special packaging',
  SAE: 'Stamping',
  SAI: 'Consignee unload',
  SG: 'Shrink-wrap',
  SH: 'Special handling',
  SM: 'Special finish',
  SU: 'Set-up',
  TAB: 'Tank renting',
  TT: 'Transportation - third party billing',
  TV: 'Transportation by vendor',
  V1: 'Drop yard',
  V2: 'Drop dock',
  WH: 'Warehousing',
  XAA: 'Combine all same day shipment',
  YY: 'Split pick-up',
  ZZZ: 'Mutually defined',
};

interface ExemptionReason {
  category: VatCategory;
  /** Official text required by BR-KSA-CL-05. Undefined when the text is free (VATEX-SA-OOS). */
  text?: string;
  /** The Arabic text of the same list, for printed invoices. */
  arabicText?: string;
}

/** VAT exemption and zero-rating reason codes published by ZATCA. */
export const EXEMPTION_REASONS: Readonly<Record<string, ExemptionReason>> = {
  'VATEX-SA-29': {
    category: 'E',
    text: 'Financial services mentioned in Article 29 of the VAT Regulations',
    arabicText: 'الخدمات المالية',
  },
  'VATEX-SA-29-7': {
    category: 'E',
    text: 'Life insurance services mentioned in Article 29 of the VAT Regulations',
    arabicText: 'عقد تأمين على الحياة',
  },
  'VATEX-SA-30': {
    category: 'E',
    text: 'Real estate transactions mentioned in Article 30 of the VAT Regulations',
    arabicText: 'التوريدات العقارية المعفاة من الضريبة',
  },
  'VATEX-SA-32': { category: 'Z', text: 'Export of goods', arabicText: 'صادرات السلع من المملكة' },
  'VATEX-SA-33': { category: 'Z', text: 'Export of services', arabicText: 'صادرات الخدمات من المملكة' },
  'VATEX-SA-34-1': { category: 'Z', text: 'The international transport of goods', arabicText: 'النقل الدولي للسلع' },
  'VATEX-SA-34-2': { category: 'Z', text: 'International transport of passengers', arabicText: 'النقل الدولي للركاب' },
  'VATEX-SA-34-3': {
    category: 'Z',
    text: 'Services directly connected and incidental to a Supply of international passenger transport',
    arabicText: 'الخدمات المرتبطة مباشرة أو عرضيًا بتوريد النقل الدولي للركاب',
  },
  'VATEX-SA-34-4': { category: 'Z', text: 'Supply of a qualifying means of transport', arabicText: 'توريد وسائل النقل المؤهلة' },
  'VATEX-SA-34-5': {
    category: 'Z',
    text: 'Any services relating to Goods or passenger transportation, as defined in article twenty five of these Regulations',
    arabicText: 'الخدمات ذات الصلة بنقل السلع أو الركاب، وفقًا للتعريف الوارد بالمادة الخامسة والعشرين من اللائحة التنفيذية لنظام ضريبة القيمة المضافة',
  },
  'VATEX-SA-35': { category: 'Z', text: 'Medicines and medical equipment', arabicText: 'الأدوية والمعدات الطبية' },
  'VATEX-SA-36': { category: 'Z', text: 'Qualifying metals', arabicText: 'المعادن المؤهلة' },
  'VATEX-SA-EDU': { category: 'Z', text: 'Private education to citizen', arabicText: 'الخدمات التعليمية الخاصة للمواطنين' },
  'VATEX-SA-HEA': { category: 'Z', text: 'Private healthcare to citizen', arabicText: 'الخدمات الصحية الخاصة للمواطنين' },
  'VATEX-SA-MLTRY': { category: 'Z', text: 'Supply of qualified military goods', arabicText: 'توريد السلع العسكرية المؤهلة' },
  'VATEX-SA-OOS': { category: 'O' },
};

/** Previous invoice hash to use for the very first invoice of a device. */
export const GENESIS_PIH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';
