// Sample invoices shared by the ZATCA SDK check and the sandbox check. All names and numbers are made up.

export const seller = {
  name: 'مؤسسة فوترة التجريبية',
  vatNumber: '312345678900003',
  id: { scheme: 'CRN', value: '1010010000' },
  address: {
    street: 'طريق الملك فهد',
    buildingNumber: '2322',
    additionalNumber: '8228',
    district: 'العليا',
    city: 'الرياض',
    postalCode: '12211',
    region: 'الرياض',
    countryCode: 'SA',
  },
};

export const businessBuyer = {
  name: 'شركة المشتري المحدودة',
  vatNumber: '300000000000003',
  address: {
    street: 'شارع التحلية',
    buildingNumber: '1111',
    additionalNumber: '2222',
    district: 'الروضة',
    city: 'جدة',
    postalCode: '23435',
    region: 'مكة المكرمة',
    countryCode: 'SA',
  },
};

const goods = [
  { name: 'حاسوب محمول', quantity: 1, unitPrice: '3500.00' },
  { name: 'فأرة لاسلكية', quantity: 3, unitPrice: '45.50' },
];

/** Invoice inputs without the date, time, counter and previous hash, which each check sets. */
export const samples = {
  'simplified-invoice': { kind: 'simplified', number: 'SME-0001', lines: goods },
  'standard-invoice': {
    kind: 'standard',
    number: 'STD-0001',
    buyer: businessBuyer,
    supplyDate: '2026-12-20',
    paymentMeansCode: '42',
    lines: goods,
  },
  'simplified-credit-note': {
    kind: 'simplified',
    type: 'credit-note',
    number: 'SME-CN-0001',
    billingReference: 'SME-0001',
    noteReason: 'إرجاع فأرة لاسلكية',
    paymentMeansCode: '10',
    lines: [{ name: 'فأرة لاسلكية', quantity: 1, unitPrice: '45.50' }],
  },
  'simplified-debit-note': {
    kind: 'simplified',
    type: 'debit-note',
    number: 'SME-DN-0001',
    billingReference: 'SME-0001',
    noteReason: 'رسوم توصيل لم تحتسب',
    paymentMeansCode: '10',
    lines: [{ name: 'رسوم توصيل', quantity: 1, unitPrice: '25.00' }],
  },
  'standard-credit-note': {
    kind: 'standard',
    type: 'credit-note',
    number: 'STD-CN-0001',
    buyer: businessBuyer,
    billingReference: 'STD-0001',
    noteReason: 'خصم متفق عليه',
    paymentMeansCode: '42',
    lines: [{ name: 'خصم', quantity: 1, unitPrice: '200.00' }],
  },
  'standard-debit-note': {
    kind: 'standard',
    type: 'debit-note',
    number: 'STD-DN-0001',
    buyer: businessBuyer,
    billingReference: 'STD-0001',
    noteReason: 'فرق سعر متفق عليه',
    paymentMeansCode: '30',
    lines: [{ name: 'تعديل سعر', quantity: 1, unitPrice: '100.00' }],
  },
  'simplified-mixed-vat': {
    kind: 'simplified',
    number: 'SME-0002',
    lines: [
      { name: 'خدمة صيانة', quantity: 2, unitPrice: '150.00' },
      { name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' },
      { name: 'خدمة مالية', quantity: 1, unitPrice: '20.00', vatCategory: 'E', exemptionReasonCode: 'VATEX-SA-29' },
    ],
  },
  'simplified-decimal-quantity': {
    kind: 'simplified',
    number: 'SME-0003',
    lines: [{ name: 'وقود (لتر)', quantity: '12.5', unitPrice: '2.18', unitCode: 'LTR' }],
  },
};
