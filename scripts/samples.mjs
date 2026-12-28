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
  'simplified-discounts': {
    kind: 'simplified',
    number: 'SME-0004',
    lines: [
      { name: 'حاسوب محمول', quantity: 1, unitPrice: '3500.00', discounts: [{ percent: 10, reason: 'عرض نهاية العام' }] },
      { name: 'فأرة لاسلكية', quantity: 3, unitPrice: '45.50', charges: [{ amount: '4.00', reasonCode: 'PC', reason: 'تغليف هدية' }] },
      // 5% of 2.90 ends in half a halala.
      { name: 'قلم', quantity: 1, unitPrice: '2.90', discounts: [{ percent: 5 }] },
    ],
    discounts: [{ amount: '50.00', reasonCode: '95', reason: 'قسيمة خصم' }],
    charges: [{ amount: '25.00', reasonCode: 'DL', reason: 'توصيل' }],
  },
  'simplified-discount-mixed-vat': {
    kind: 'simplified',
    number: 'SME-0005',
    lines: [
      { name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' },
      { name: 'فرشاة أسنان', quantity: 2, unitPrice: '9.95' },
    ],
    discounts: [{ percent: '7.5', reason: 'خصم العملاء الدائمين' }],
  },
  'simplified-taxed-delivery': {
    kind: 'simplified',
    number: 'SME-0006',
    lines: [{ name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' }],
    charges: [{ amount: '15.00', reasonCode: 'DL', reason: 'توصيل', vatCategory: 'S' }],
  },
  'standard-charge-percent': {
    kind: 'standard',
    number: 'STD-0002',
    buyer: businessBuyer,
    supplyDate: '2026-12-20',
    paymentMeansCode: '30',
    lines: goods,
    discounts: [{ percent: 5, reasonCode: '64' }],
    charges: [{ percent: '2.5', reasonCode: 'SAA' }],
  },
  'standard-export': {
    kind: 'standard',
    number: 'STD-0003',
    transaction: { export: true },
    buyer: {
      name: 'Example Trading Ltd',
      id: { scheme: 'OTH', value: 'GB123456789' },
      address: { street: '1 Example Street', city: 'London', postalCode: 'EC1A 1BB', countryCode: 'GB' },
    },
    supplyDate: '2026-12-20',
    paymentMeansCode: '42',
    lines: [{ name: 'تمور', quantity: 100, unitPrice: '18.00', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-32' }],
  },
  'simplified-summary': {
    kind: 'simplified',
    number: 'SME-0007',
    transaction: { summary: true },
    buyer: { name: 'شركة المشتري المحدودة' },
    supplyDate: '2026-12-01',
    supplyEndDate: '2026-12-20',
    lines: goods,
  },
  'standard-prepayment': {
    kind: 'standard',
    type: 'prepayment',
    number: 'ADV-0001',
    buyer: businessBuyer,
    paymentMeansCode: '42',
    lines: [{ name: 'دفعة مقدمة عن خدمة استشارية', quantity: 1, unitPrice: '1000.00' }],
  },
  'simplified-prepayment': {
    kind: 'simplified',
    type: 'prepayment',
    number: 'ADV-0002',
    lines: [{ name: 'عربون حاسوب محمول', quantity: 1, unitPrice: '500.00' }],
  },
  'standard-after-prepayment': {
    kind: 'standard',
    number: 'STD-0004',
    buyer: businessBuyer,
    supplyDate: '2026-12-20',
    paymentMeansCode: '42',
    lines: [{ name: 'خدمة استشارية', quantity: 10, unitPrice: '250.00' }],
    prepayments: [
      {
        number: 'ADV-0001',
        uuid: '8e6000cf-1a98-4174-b3e7-b5d5954bc10d',
        issueDate: '2026-12-01',
        issueTime: '09:30:00',
        taxableAmount: '1000.00',
      },
    ],
  },
  // The amounts of the second example in ZATCA's XML implementation standard (9.5).
  'simplified-after-prepayments': {
    kind: 'simplified',
    number: 'SME-0008',
    lines: [{ name: 'حقيبة حاسوب', quantity: 1, unitPrice: '200.00' }],
    prepayments: [
      {
        number: '46531',
        issueDate: '2021-07-31',
        issueTime: '12:28:17',
        taxableAmount: '40.00',
        vatCategory: 'E',
        exemptionReasonCode: 'VATEX-SA-29',
      },
      { number: '465334341', issueDate: '2022-07-31', issueTime: '12:29:17', taxableAmount: '10.00' },
      { number: '86531', issueDate: '2019-02-28', issueTime: '12:29:37', taxableAmount: '50.00', vatRate: 5 },
    ],
  },
};
