# fawtara

[![CI](https://github.com/seifeddineamireche/fawtara/actions/workflows/ci.yml/badge.svg)](https://github.com/seifeddineamireche/fawtara/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.md)

مكتبة TypeScript مفتوحة المصدر **للفوترة الإلكترونية في السعودية (فاتورة)**، للمرحلة الأولى (الإصدار والحفظ) والمرحلة الثانية (الربط والتكامل). تبني ملف الفاتورة بصيغة UBL 2.1، وتوقّعه بختم التشفير، وتضع فيه رمز الاستجابة السريعة (QR)، وتربط كل فاتورة بالتي قبلها، وتطبع الفاتورة بالعربية والإنجليزية. ولا تحتاج إلى أي حزمة أخرى.

> **غير رسمية.** لم تصنع هيئة الزكاة والضريبة والجمارك هذه المكتبة، ولا تعتمدها ولا تدعمها. وكما تقول الهيئة نفسها، نجاح الفاتورة في أداة الفحص لا يعني أنها معتمدة، ولا يعفيك من الالتزام بلائحة الفوترة الإلكترونية. جرّب كل شيء في بيئة الاختبار (sandbox) قبل التشغيل الفعلي.

نجحت 20 فاتورة من 20 في [أداة الفحص الرسمية](#الفحص-بأداة-الهيئة-الرسمية)، ونجحت خطوات التسجيل والإرسال كلها في [بوابة المطورين](#الفحص-في-بوابة-المطورين).

## المحتويات

- [التثبيت](#التثبيت)
- [مصطلحات الهيئة في المكتبة](#مصطلحات-الهيئة-في-المكتبة)
- [الفاتورة الضريبية المبسطة](#الفاتورة-الضريبية-المبسطة)
- [الفاتورة الضريبية والإشعارات](#الفاتورة-الضريبية-والإشعارات)
- [الخصومات والرسوم الإضافية](#الخصومات-والرسوم-الإضافية)
- [الدفعات المقدمة](#الدفعات-المقدمة)
- [الفواتير بعملة أجنبية](#الفواتير-بعملة-أجنبية)
- [التصدير والمعاملات الخاصة](#التصدير-والمعاملات-الخاصة)
- [نسبة الصفر والإعفاء وخارج نطاق الضريبة](#نسبة-الصفر-والإعفاء-وخارج-نطاق-الضريبة)
- [فحص الفاتورة قبل إصدارها](#فحص-الفاتورة-قبل-إصدارها)
- [التسجيل لدى الهيئة](#التسجيل-لدى-الهيئة)
- [عداد الفواتير وبصمة الفاتورة السابقة](#عداد-الفواتير-وبصمة-الفاتورة-السابقة)
- [إرسال الفواتير واعتمادها](#إرسال-الفواتير-واعتمادها)
- [طباعة الفاتورة](#طباعة-الفاتورة)
- [ملف PDF/A-3 وفيه ملف XML](#ملف-pdfa-3-وفيه-ملف-xml)
- [دوال المكتبة](#دوال-المكتبة)
- [ما لا تدعمه المكتبة بعد](#ما-لا-تدعمه-المكتبة-بعد)
- [الفحص بأداة الهيئة الرسمية](#الفحص-بأداة-الهيئة-الرسمية)
- [الفحص في بوابة المطورين](#الفحص-في-بوابة-المطورين)
- [تطوير المكتبة](#تطوير-المكتبة)

## التثبيت

```sh
npm install fawtara
```

تحتاج إلى Node.js 20 أو أحدث. والمكتبة وحدة ES، فاستعمل معها `import`.

## مصطلحات الهيئة في المكتبة

أسماء الحقول والدوال بالإنجليزية. وهذا ما يقابلها في وثائق الهيئة:

<div dir="rtl">

| في المكتبة | المقصود به |
| --- | --- |
| `simplified` | الفاتورة الضريبية المبسطة، وتصدر غالبًا للمستهلك (B2C) |
| `standard` | الفاتورة الضريبية، وتصدر غالبًا لمنشأة أخرى (B2B) |
| `credit-note` و `debit-note` | الإشعار الدائن والإشعار المدين |
| `prepayment` | فاتورة الدفعة المقدمة |
| `icv` | عداد الفواتير |
| `invoiceHash` | بصمة الفاتورة (hash)، وتسميها الهيئة أيضًا «تجزئة الفاتورة» |
| `pih` | بصمة الفاتورة السابقة |
| `uuid` | رقم التعريف الموحد عالميًا |
| `certificate` | الشهادة التي تعطيك إياها الهيئة، وفيها معرف ختم التشفير (CSID) |
| `reportInvoice` | إرسال الفاتورة المبسطة إلى الهيئة (Reporting) |
| `clearInvoice` | اعتماد الهيئة للفاتورة الضريبية (Clearance) |

</div>

## الفاتورة الضريبية المبسطة

```ts
import { signInvoice, GENESIS_PIH } from 'fawtara';

const invoice = signInvoice(
  {
    kind: 'simplified',
    number: 'SME-0001',
    issueDate: '2026-12-20',
    issueTime: '10:15:00',
    icv: 1, // عداد الفواتير لهذا الجهاز
    pih: GENESIS_PIH, // بصمة الفاتورة السابقة، وهذه القيمة لأول فاتورة فقط
    seller: {
      name: 'مؤسسة المثال التجارية',
      vatNumber: '399999999900003',
      id: { scheme: 'CRN', value: '1010010000' }, // السجل التجاري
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
      { name: 'حاسوب محمول', quantity: 1, unitPrice: '3500.00' }, // السعر دون الضريبة
      { name: 'فأرة لاسلكية', quantity: 3, unitPrice: '45.50' },
    ],
  },
  {
    certificate: process.env.ZATCA_CERTIFICATE!, // الشهادة
    privateKey: process.env.ZATCA_PRIVATE_KEY!, // المفتاح الخاص
  },
);

invoice.xml; // ملف الفاتورة الموقّع، جاهز للإرسال إلى الهيئة
invoice.qr; // محتوى رمز الاستجابة السريعة، انظر «طباعة الفاتورة»
invoice.invoiceHash; // بصمة الفاتورة، وتحتاجها الفاتورة التالية
invoice.totals; // { taxExclusive: '3636.50', vat: '545.48', taxInclusive: '4181.98', ... }
```

تقبل المكتبة الشهادة بصيغة PEM أو base64، أو كما تعيدها الهيئة في الحقل `binarySecurityToken`. وتقبل المفتاح الخاص (secp256k1) بصيغة PEM أو base64. لا تكتب المفتاح في الكود، ولا ترفعه إلى GitHub.

والتوقيع بمعيار XAdES وخوارزمية ECDSA (secp256k1)، كما تطلب الهيئة.

الفاتورة التالية تأخذ `icv` أكبر بواحد، وتأخذ في `pih` بصمة هذه الفاتورة. ويمكن أن تحفظهما `InvoiceChain` عنك، كما في [عداد الفواتير وبصمة الفاتورة السابقة](#عداد-الفواتير-وبصمة-الفاتورة-السابقة).

## الفاتورة الضريبية والإشعارات

```ts
const invoice = signInvoice(
  {
    kind: 'standard',
    type: 'invoice', // أو إشعار دائن أو مدين: 'credit-note' / 'debit-note'
    number: 'STD-0001',
    issueDate: '2026-12-20',
    issueTime: '10:15:00',
    supplyDate: '2026-12-20', // تاريخ التوريد، وهو إلزامي هنا
    paymentMeansCode: '42', // طريقة الدفع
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

طريقة الدفع `paymentMeansCode` إلزامية في الفاتورة الضريبية. ورموزها: `10` نقدًا، و `30` آجل، و `42` حساب بنكي، و `48` بطاقة، و `1` غير محددة.

يحتاج الإشعار الدائن والإشعار المدين أيضًا إلى `billingReference`، وهو رقم الفاتورة الأصلية، وإلى `noteReason`، وهو سبب الإشعار.

## الخصومات والرسوم الإضافية

يمكنك أن تضع الخصومات في `discounts` والرسوم الإضافية في `charges`، على بند واحد أو على الفاتورة كلها. ولكل منها مبلغ (`amount`) أو نسبة مئوية (`percent`):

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

- المبالغ كلها دون الضريبة، وتُحسب الضريبة على السعر بعد الخصومات والرسوم.
- نسبة البند تُحسب من الكمية × سعر الوحدة، ونسبة الفاتورة تُحسب من مجموع البنود. والنسب تُجمع ولا تتداخل: خصم 10% مع خصم 5% يساوي خصم 15%.
- تطلب الهيئة رمز السبب `reasonCode` مع الرسوم، مثل `DL` للتوصيل و `PC` للتغليف. تجد الرموز كلها في `CHARGE_REASONS`. أما رموز الخصومات فاختيارية، وتجدها في `DISCOUNT_REASONS`.
- إذا اختلفت فئة الضريبة أو نسبتها بين البنود، فالنسبة المئوية (`percent`) تُطبَّق على كل فئة. أما المبلغ (`amount`) فعليك أن تقول إلى أي فئة ينتمي، بالحقل `vatCategory`، وبالحقل `vatRate` عند الحاجة.
- يمكن أن يخضع الرسم للنسبة الأساسية حتى لو لم يخضع لها أي بند، مثل توصيل الأدوية: <code dir="ltr">{ amount: '15.00', reasonCode: 'DL', vatCategory: 'S' }</code>.
- تُقرَّب المبالغ إلى أقرب هللة، ونصف الهللة يُقرَّب إلى الأعلى. وقاعدة الهيئة `BR-KSA-EN16931-03` تحسب النسب بأعداد عشرية تقريبية، فتنقص هللة أحيانًا: 5% من 2.90 تساوي 0.145، وتجعلها القاعدة 0.14. في هذه الحالة تكتب المكتبة المبلغ وحده دون النسبة، حتى لا تأخذ فاتورة صحيحة تنبيهًا.

## الدفعات المقدمة

إذا استلمت دفعة قبل التوريد، فلها فاتورة خاصة بها، نوعها `prepayment`:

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

ثم اخصمها من فاتورة التوريد:

```ts
const input = {
  // ...
  lines: [{ name: 'خدمة استشارية', quantity: 10, unitPrice: '250.00' }],
  prepayments: [
    {
      number: 'ADV-0001',
      uuid: advance.uuid, // اختياري اليوم، وتقول الهيئة إنه سيصبح إلزاميًا
      issueDate: '2026-12-01',
      issueTime: '09:30:00',
      taxableAmount: '1000.00', // دون الضريبة
    },
  ],
};
const totals = computeTotals(input);
totals.taxInclusive; // '2875.00' وهو مبلغ التوريد كله مع الضريبة
totals.prepaid; // '1150.00' وهو ما دُفع من قبل
totals.payable; // '1725.00' وهو الباقي، ويظهر أيضًا في رمز الاستجابة السريعة
```

- إذا كان في فاتورة الدفعة المقدمة أكثر من فئة أو نسبة ضريبة، فاكتب عنصرًا لكل واحدة منها، ومعه `vatCategory` و `vatRate` و `exemptionReasonCode`. تجد هذه القيم في `totals.breakdown` من فاتورة الدفعة المقدمة.
- يمكنك أن تخصم جزءًا من الدفعة، ثم تخصم الباقي من فاتورة لاحقة. لا تعرف المكتبة ما خصمته من قبل، فاحسبه أنت.
- تسمح الهيئة أيضًا بخصم مبلغ أكبر من قيمة الفاتورة، فيصبح `payable` سالبًا. وإذا أعدت الفرق إلى العميل فالهيئة تطلب له إشعارًا دائنًا.
- تُخصم الدفعات المقدمة من الفواتير فقط، وليس من الإشعارات ولا من فاتورة دفعة مقدمة أخرى.

## الفواتير بعملة أجنبية

يمكن أن تكون المبالغ بعملة أخرى، لكن الهيئة تطلب مبلغ الضريبة بالريال أيضًا. لذلك اكتب قيمة الوحدة الواحدة من العملة بالريال:

```ts
const input = {
  // ...
  currency: 'USD', // إذا لم تكتبها فالعملة هي الريال
  exchangeRate: '3.75', // الدولار الواحد يساوي 3.75 ريالات
  lines: [{ name: 'مواد كيميائية صناعية', quantity: 1250, unitPrice: '40.00' }],
};
const totals = computeTotals(input);
totals.payable; // '57500.00' بالدولار
totals.vat; // '7500.00' بالدولار
totals.vatInSar; // '28125.00' بالريال، واكتبه على الفاتورة المطبوعة
```

- لا تبحث المكتبة عن سعر الصرف. تطلب اللائحة التنفيذية لضريبة القيمة المضافة سعر التحويل اليومي للبنك المركزي السعودي في تاريخ استحقاق الضريبة.
- يذكر ملف الفاتورة سعر الصرف ومبلغ الضريبة بالريال. وكل المبالغ الأخرى بعملة الفاتورة، ومنها الخصومات والرسوم والدفعات المقدمة.
- تقبل الهيئة منزلتين عشريتين على الأكثر في كل العملات، حتى في الدينار الكويتي والدينار البحريني والريال العماني.
- العملات المقبولة موجودة في `CURRENCY_CODES`. وليس فيها الرموز الحديثة التي ترفضها قواعد الهيئة، مثل `MRU` للأوقية الموريتانية.
- مبلغ الضريبة في رمز الاستجابة السريعة يكون بعملة الفاتورة، كما يقول معيار ميزات الأمان عند الهيئة (BT-110). وعندما تنشئ أداة الهيئة الرمز بنفسها تكتبه بالريال، لكنها تقبل الاثنين.

## التصدير والمعاملات الخاصة

```ts
const input = {
  kind: 'standard',
  transaction: { export: true }, // فاتورة تصدير
  // ...
};
```

وهذه هي المعاملات الخاصة كلها:

<div dir="rtl">

| الحقل | المعاملة |
| --- | --- |
| `export` | تصدير سلع أو خدمات |
| `summary` | ملخص الفاتورة، لتوريدات خلال مدة |
| `nominal` | التوريد المفترض |
| `thirdParty` | فاتورة أصدرها طرف ثالث بالنيابة عن المورد |
| `selfBilled` | الفاتورة الذاتية، أي التي يصدرها العميل بالنيابة عن المورد |

</div>

- ليس في فاتورة التصدير رقم ضريبي للمشتري، فاكتب له معرفًا آخر في `buyer.id`.
- يحتاج ملخص الفاتورة المبسطة إلى اسم المشتري، وإلى بداية المدة ونهايتها في `supplyDate` و `supplyEndDate`.
- الفاتورة الذاتية للفواتير الضريبية فقط، ولا تصلح للتصدير.

## نسبة الصفر والإعفاء وخارج نطاق الضريبة

```ts
lines: [
  { name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' },
  { name: 'خدمة مالية', quantity: 1, unitPrice: '20.00', vatCategory: 'E', exemptionReasonCode: 'VATEX-SA-29' },
];
```

<div dir="rtl">

| `vatCategory` | الفئة |
| --- | --- |
| `S` | خاضعة للنسبة الأساسية، وهي الفئة إذا لم تكتب شيئًا |
| `Z` | خاضعة لنسبة الصفر |
| `E` | معفاة من الضريبة |
| `O` | خارج نطاق الضريبة |

</div>

- مع `Z` و `E` تضيف المكتبة نص السبب الرسمي بنفسها. تجد الأسباب ورموزها في `EXEMPTION_REASONS`.
- مع `O` اكتب السبب بنفسك في `exemptionReason`، والرمز هو `VATEX-SA-OOS`. ولا يمكن أن تجتمع هذه الفئة مع فئة أخرى في فاتورة واحدة.

## فحص الفاتورة قبل إصدارها

تفحص كل دالة الفاتورة أولًا. وإذا وجدت خطأً أوقفت العمل بالخطأ `InvoiceValidationError`، ومعه قائمة الأخطاء. ويمكنك أن تفحص دون إصدار:

```ts
import { validateInvoice } from 'fawtara';

const { valid, issues, warnings } = validateInvoice(input);
// issues: [{ code: 'BR-KSA-37', field: 'seller.address.buildingNumber', message: 'Building number must be 4 digits.' }]
// warnings: [{ code: 'BR-KSA-F-08', field: 'seller.id.value', message: 'A CRN number should be 10 digits.' }]
```

رمز الخطأ هو رقم القاعدة عند الهيئة. وإذا لم تكن للهيئة قاعدة مقابلة، فالرمز يبدأ بـ `FAWTARA`. والرسائل بالإنجليزية.

أما `warnings` ففيها ما تقبله الهيئة لكنها تنبّه إليه، فلا توقف الفاتورة أبدًا. وتعيدها أيضًا `buildInvoice` و `signInvoice`. وهي تشمل:

- أرقام التعريف التي لا تبدو صحيحة، مثل سجل تجاري أو رقم موحد (700) أو رقم مميز أو هوية وطنية أو إقامة، إذا كان طوله خاطئًا أو كان أول رقم فيه خاطئًا، والأرقام المختلقة مثل 1234567890؛
- الفواتير المبسطة التي مر على إصدارها أكثر من 24 ساعة؛
- النصوص الأطول من حدود الهيئة، وأسماء البنود الأقصر من 3 أحرف؛
- الفواتير بعملة أجنبية إذا كان مبلغ الضريبة بالريال يساوي مبلغها بتلك العملة، وسببه غالبًا سعر صرف خاطئ.

وهناك تنبيهان من المكتبة نفسها.

الأول `FAWTARA-VAT-NUMBER`، لرقم يبدو أن فيه خطأ كتابة: الرقم الضريبي للبائع أو المشتري، أو الرقم المميز للمشتري. وتعيده أيضًا `createCsr` في `warnings`، فانظر إليها قبل أن تطلب الشهادة من الهيئة. فالرقم العاشر فيه رقم تحقق. لا يوجد مصدر رسمي يشرح حسابه، لكن [Mohamed Abdelbaky](https://github.com/Mabdelbaky1-lab/saudi-vat-check) استنتج الحساب من أرقام تنشرها الشركات. والرقمان اللذان تستعملهما الهيئة في أمثلتها لا يوافقان هذا الحساب، فلا تنبّه المكتبة إليهما.

والثاني `FAWTARA-CERTIFICATE-VAT`، وتعيده `signInvoice` وحدها، عندما تكون الشهادة لرقم ضريبي غير رقم البائع. وترفض الهيئة هذه الفاتورة. يحدث ذلك مثلًا بعد التجربة في بوابة المطورين، لأن شهادة الإنتاج فيها تكون دائمًا للرقم 399999999900003، أو عند استعمال شهادة شركة أخرى. ولتعرف ذلك قبل التوقيع، قارن الرقمين بنفسك:

```ts
import { parseCertificate } from 'fawtara';

parseCertificate(signer.certificate).vatNumber; // '399999999900003'
```

أما الفاتورة الذاتية فيرسلها المشتري، فيجوز أن تكون الشهادة باسمه.

في 27 ديسمبر 2026 قورنت تنبيهات الإصدار 0.4.0 بملفات القواعد في أداة الهيئة (الإصدار <span dir="ltr">238-R3.4.9</span>)، على أكثر من 5,800 فاتورة مختلقة. وتطابقت كلها، إلا فاتورة واحدة تجاوزت حد 24 ساعة أثناء الفحص نفسه.

## التسجيل لدى الهيئة

لكل وحدة تصدر الفواتير، مثل نقطة بيع أو خادم أو نظام ERP، مفتاح وشهادة خاصان بها. وتأخذ رمز OTP من [منصة فاتورة](https://fatoora.zatca.gov.sa)، وهو صالح لساعة واحدة.

```ts
import { createCsr, generateKeyPair, signInvoice, ZatcaClient } from 'fawtara';

const { privateKey } = generateKeyPair(); // احفظه سرًا: به تُوقَّع كل فواتير هذه الوحدة
const csr = createCsr({
  privateKey,
  environment: 'production', // أو 'sandbox' أو 'simulation'
  commonName: 'POS-001',
  serialNumber: '1-MyCompany|2-1.0.0|3-ed22f1d8-e6a2-1118-9b58-d9a8f11e445f', // المزود ثم الإصدار ثم الرقم التسلسلي للوحدة
  vatNumber: '399999999900003',
  organizationName: 'مؤسسة المثال التجارية',
  // اسم الفرع. وفي المجموعة الضريبية: الرقم المميز للعضو، وهو 10 أرقام
  organizationUnit: 'فرع الرياض',
  invoiceTypes: 'both', // أو 'standard' أو 'simplified'
  address: 'الرياض، طريق الملك فهد 2322',
  industry: 'Retail',
});

const zatca = new ZatcaClient({ environment: 'production' });

// 1. شهادة الامتثال
const compliance = await zatca.requestComplianceCsid({ csr, otp: '123456' });

// 2. فحوص الامتثال: عينة موقّعة من كل نوع تصدره الوحدة
const sample = signInvoice(sampleInvoice, { certificate: compliance.binarySecurityToken, privateKey });
const check = await zatca.checkCompliance(compliance, sample);
check.accepted; // true إذا قبلتها الهيئة
check.validationResults.errorMessages; // وإلا فهذه رسائل الخطأ

// 3. شهادة الإنتاج. احفظ منها binarySecurityToken و secret مع المفتاح الخاص
const production = await zatca.requestProductionCsid(compliance, compliance.requestId);
```

البيئات ثلاث: `sandbox` هي بوابة المطورين، و `simulation` هي بيئة المحاكاة، و `production` هي بيئة الإنتاج. تختار `createCsr` قالب الشهادة المناسب لكل بيئة، وتفحص الحقول أولًا. وإذا وجدت خطأً أوقفت العمل بالخطأ `CsrValidationError`، ومعه قائمة الأخطاء. وفي `warnings` تنبيه إذا بدا أن في الرقم الضريبي خطأ كتابة.

## عداد الفواتير وبصمة الفاتورة السابقة

تطلب الهيئة أن تكون كل فواتير الوحدة وإشعاراتها في سلسلة واحدة. لكل فاتورة رقم في العداد (`icv`) يزيد بواحد، وفيها بصمة الفاتورة التي قبلها (`pih`). ولا يجوز أن يكون في العداد فراغ، ولا أن يتكرر فيه رقم. تحفظ `InvoiceChain` الاثنين عنك:

```ts
import { FileChainStore, InvoiceChain } from 'fawtara';

const signer = { certificate: production.binarySecurityToken, privateKey };
const chain = new InvoiceChain(new FileChainStore('/var/lib/my-app/pos-001')); // مجلد لكل وحدة

// مرة واحدة فقط، عند بدء الوحدة. وإذا أصدرت الوحدة فواتير من قبل، فاكتب آخر فاتورة:
// await chain.start({ icv: 120, invoiceHash: '...' });
await chain.start();

// ثم لكل فاتورة، من غير العداد والبصمة
const invoice = await chain.sign(input, signer);
invoice.icv; // 1
```

- تُحفظ الفاتورة الموقّعة كاملة مع رقمها في خطوة واحدة، قبل أن تصل إليك. فإذا توقف البرنامج فجأة، أكملت السلسلة بعده دون فراغ. والفاتورة التي فيها خطأ لا تأخذ رقمًا.
- إذا توقف برنامجك قبل أن يحفظ آخر فاتورة أو يرسلها، فستجدها في <code dir="ltr">(await chain.last())?.invoice</code>. أرسلها كما هي، ولا توقّعها مرة أخرى.
- إذا رفضت الهيئة فاتورة، فصحّحها ووقّعها فاتورة جديدة، لأن المرفوضة تحتفظ برقمها. وإذا انقطعت الشبكة أو انتهت المهلة، فأرسل الفاتورة نفسها مرة أخرى.
- يمكن لعدة برامج على الحاسوب نفسه أن تستعمل المجلد نفسه. وإذا كان المجلد فارغًا، توقفت `sign` بخطأ ولم تبدأ العد من 1، كما يحدث في حاوية (container) ليس لها قرص دائم.
- ضع المجلد في مكان لا يستطيع المستخدمون تغييره، واحتفظ بنسخة احتياطية منه. ولا تكمل أبدًا من نسخة قديمة، لأن الأرقام ستتكرر.

ولتحفظ السلسلة في قاعدة بيانات، اكتب دالتي `ChainStore`. والمفتاح الأساسي في الجدول يضمن ألا يأخذ حاسوبان الرقم نفسه. وهذا مثال مع PostgreSQL:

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

## إرسال الفواتير واعتمادها

```ts
// الفاتورة المبسطة: أرسلها خلال 24 ساعة
const reported = await zatca.reportInvoice(production, await chain.sign(simplified, signer));
reported.accepted; // هل قبلتها الهيئة
reported.status; // 'REPORTED' أو 'NOT_REPORTED'

// الفاتورة الضريبية: خذ اعتماد الهيئة قبل أن ترسلها إلى المشتري
const cleared = await zatca.clearInvoice(production, await chain.sign(standard, signer));
cleared.clearedInvoice; // الملف الذي ختمته الهيئة: احفظه وأرسله إلى المشتري
```

- إذا قبلت الهيئة الفاتورة كان `accepted` هو `true`. الجواب HTTP 200 قبول، والجواب HTTP 202 قبول مع تنبيهات.
- إذا رفضتها (HTTP 400) أو كانت مكررة (HTTP 409) كان `accepted` هو `false`، ومعه رسائل الهيئة.
- أخطاء HTTP الأخرى وانقطاع الشبكة وانتهاء المهلة توقف العمل بالخطأ `ZatcaApiError`، وفيه `status` وجواب الخادم `body`.
- تستعمل المكتبة `fetch` الموجودة في Node.js. وإذا أردت غيرها فمرّرها في الخيار `fetch`.

## طباعة الفاتورة

تبني الدالة `invoiceHtml` صفحة جاهزة للطباعة بالعربية والإنجليزية، ورمز الاستجابة السريعة مرسوم فيها:

```ts
import { invoiceHtml, readQr } from 'fawtara';

// الفاتورة المبسطة: إيصال لورق بعرض 80 أو 58 مم
const receipt = invoiceHtml(simplified, { qr: invoice.qr });

// الفاتورة الضريبية: صفحة A4، وفيها الرمز الذي وضعته الهيئة في الفاتورة المعتمدة
const page = invoiceHtml(standard, { qr: readQr(cleared.clearedInvoice!)! });
```

<img src="docs/printed-invoice.png" alt="فاتورة ضريبية على صفحة A4" width="560"> <img src="docs/printed-receipt.png" alt="فاتورة ضريبية مبسطة على شكل إيصال" width="260">

- في الصفحة الحقول التي يشترط الملحق (2) من [قرار الفوترة الإلكترونية](https://zatca.gov.sa/ar/E-Invoicing/Introduction/LawsAndRegulations/Documents/20230519_E-Invoicing%20Resolution.pdf) أن تظهر في هذا النوع من الفواتير، وبالأسماء العربية المذكورة في القرار.
- الصفحة ملف HTML واحد، دون برامج ودون ملفات أخرى. اطبعها من المتصفح، أو حوّلها إلى PDF، مثلًا بأداة Puppeteer أو بالأمر `chrome --headless --print-to-pdf`.
- يجب أن يكون كل ما يظهر في الفاتورة بالعربية، ويجوز أن تضاف إليها لغة أخرى. تطبع المكتبة الأسماء والأوصاف كما كتبتها، فاكتبها بالعربية. والخيار `language: 'ar'` يحذف الكلمات الإنجليزية.
- الخيار `format` هو `'a4'` أو `'receipt'` لنوعي الفواتير. والخيار `logo` هو عنوان صورة الشعار، ويمكن أن يكون من النوع `data:`.
- ترفض المكتبة رمز فاتورة أخرى، أي رمزًا فيه بائع آخر أو مبلغ آخر، أو وقت آخر في الفاتورة المبسطة.
- **الصفحة وحدها لا تكفي لمشتري الفاتورة الضريبية.** تشترط الهيئة أن ترسل إليه ملف XML المعتمد، أو [ملف PDF/A-3 وفيه ملف XML](#ملف-pdfa-3-وفيه-ملف-xml).

وإذا أردت تصميمًا خاصًا بك، ترسم الدالة `qrSvg` الرمز وحده، ومعه الإطار الأبيض الذي تحتاجه أجهزة المسح:

```ts
import { qrSvg } from 'fawtara';

qrSvg(invoice.qr, { size: '35mm' }); // '<svg xmlns="http://www.w3.org/2000/svg" width="35mm" ...'
```

## ملف PDF/A-3 وفيه ملف XML

يستلم مشتري الفاتورة الضريبية ملف XML المعتمد، أو ملف PDF/A-3 بداخله هذا الملف، وهو ملف يمكن للناس قراءته أيضًا. اطبع الصفحة بمتصفح Chrome، ثم تضع الدالة `invoicePdf` ملف XML فيها:

```ts
import { writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer';
import { invoiceFileName, invoiceHtml, invoicePdf, readQr } from 'fawtara';

const xml = cleared.clearedInvoice!; // الفاتورة التي أعادتها الهيئة
const browser = await puppeteer.launch();
const page = await browser.newPage();
await page.setContent(invoiceHtml(standard, { qr: readQr(xml)! }));
const printed = await page.pdf({ preferCSSPageSize: true });
await browser.close();

await writeFile(invoiceFileName(xml, 'pdf'), invoicePdf(printed, xml));
// 312345678900003_20261220T101500_STD-0001.pdf
```

- تعمل `invoicePdf` مع ملفات PDF التي يطبعها Chrome و Edge و Puppeteer و Playwright والمتصفحات الأخرى المبنية على Chromium. تضيف إلى الملف ما يشترطه المعيار PDF/A-3 (المستوى B)، ولا تغيّر الصفحات. وترفض ملفات البرامج الأخرى.
- يحتاج الجهاز الذي يطبع إلى خط فيه الحروف العربية، مثل Noto Sans Arabic. كثير من الخوادم ليس فيها خط كهذا، فيطبع Chrome مربعات فارغة، وترفض `invoicePdf` هذه الصفحة. وترفض أيضًا صفحة فاتورة أخرى إذا كانت من `invoiceHtml`، والصور التي ألوانها CMYK.
- تعطي الدالة `invoiceFileName` اسم ملف الفاتورة كما تحدده الهيئة في مواصفة ملف XML.
- أرسل إلى الهيئة ملف XML نفسه، وليس ملف PDF.

## دوال المكتبة

<div dir="rtl">

| الدالة | عملها |
| --- | --- |
| <code dir="ltr">signInvoice(input, signer, options?)</code> | تبني الفاتورة، وتحسب بصمتها، وتوقّعها، وتضيف رمز الاستجابة السريعة (المرحلة الثانية). |
| <code dir="ltr">new InvoiceChain(store)</code> | تحفظ عداد الوحدة وبصمة الفاتورة السابقة. فيها `start` و `sign` و `last`. |
| <code dir="ltr">new FileChainStore(folder)</code> | تحفظ السلسلة في مجلد، وفيه ملف لكل فاتورة. وتقرأ <code dir="ltr">get(icv)</code> فاتورة واحدة منه. |
| <code dir="ltr">buildInvoice(input, options?)</code> | تبني ملف الفاتورة دون توقيع، وتحسب بصمته. |
| <code dir="ltr">validateInvoice(input, options?)</code> | تفحص الفاتورة، وتعيد <code dir="ltr">{ valid, issues, warnings }</code>. |
| <code dir="ltr">computeTotals(input, options?)</code> | تحسب مجاميع البنود، والضريبة لكل فئة، ومجاميع الفاتورة. |
| <code dir="ltr">encodeQr(fields)</code> | تكتب محتوى رمز الاستجابة السريعة. الحقول من 1 إلى 5 هي رمز المرحلة الأولى. |
| <code dir="ltr">decodeQr(payload)</code> | تقرأ محتوى رمز الاستجابة السريعة. |
| <code dir="ltr">invoiceHtml(input, { qr })</code> | تبني صفحة الفاتورة للطباعة، على ورق A4 أو على شكل إيصال. |
| <code dir="ltr">qrSvg(payload, options?)</code> | ترسم رمز الاستجابة السريعة صورة بصيغة SVG. |
| <code dir="ltr">readQr(xml)</code> | تقرأ محتوى الرمز من ملف الفاتورة، مثل الفاتورة التي اعتمدتها الهيئة. |
| <code dir="ltr">invoicePdf(printed, xml)</code> | تنشئ ملف PDF/A-3 من ملف PDF طبعه Chrome، وتضع فيه ملف XML. |
| <code dir="ltr">invoiceFileName(xml, extension?)</code> | تعطي اسم ملف الفاتورة كما تحدده الهيئة. |
| <code dir="ltr">parseCertificate(cert)</code> | تقرأ من الشهادة الرقم الضريبي والجهة المصدرة والرقم التسلسلي والمفتاح العام والبصمة. |
| <code dir="ltr">generateKeyPair()</code> | تنشئ مفتاحين جديدين (secp256k1) بصيغة PEM. |
| <code dir="ltr">createCsr(input)</code> | تنشئ طلب الشهادة (CSR) للتسجيل والتجديد. |
| <code dir="ltr">new ZatcaClient({ environment })</code> | تتصل بالهيئة. فيها `requestComplianceCsid` و `checkCompliance` و `requestProductionCsid` و `renewProductionCsid` و `reportInvoice` و `clearInvoice`. |
| `GENESIS_PIH` | بصمة الفاتورة السابقة لأول فاتورة. |
| `EXEMPTION_REASONS` | رموز أسباب الإعفاء ونسبة الصفر، ونصوصها. |
| `DISCOUNT_REASONS` و `CHARGE_REASONS` | رموز أسباب الخصومات والرسوم الإضافية، ونصوصها. |
| `CURRENCY_CODES` | العملات التي يمكن أن تكون بها الفاتورة. |

</div>

اكتب المبالغ نصوصًا عشرية مثل `45.50` أو أعدادًا. وتحسبها المكتبة بأعداد صحيحة، فلا تظهر أخطاء الكسور العشرية. وضريبة كل بند وكل فئة تُقرَّب إلى منزلتين، ونصف الهللة يُقرَّب إلى الأعلى.

## ما لا تدعمه المكتبة بعد

- التوريدات المستمرة.
- المعاملات مع الجهات الحكومية (B2G).

نرحب بالمشكلات والاقتراحات في [صفحة المشكلات](https://github.com/seifeddineamireche/fawtara/issues)، وبطلبات الدمج. ويمكنك أن تكتب بالعربية.

## الفحص بأداة الهيئة الرسمية

يوقّع السكربت [`scripts/zatca-sdk-check.mjs`](scripts/zatca-sdk-check.mjs) عشرين فاتورة بالمكتبة، ثم يفحصها [بأداة الهيئة الرسمية (SDK)](https://sandbox.zatca.gov.sa/downloadSDK). وهذه نتيجة 29 ديسمبر 2026 مع الإصدار <span dir="ltr">238-R3.4.9</span> على Java 17: **نجحت 20 فاتورة من 20.**

<div dir="rtl">

| العينة | محتواها |
| --- | --- |
| `simplified-invoice` | فاتورة ضريبية مبسطة |
| `standard-invoice` | فاتورة ضريبية |
| `simplified-credit-note` | إشعار دائن لفاتورة مبسطة |
| `standard-debit-note` | إشعار مدين لفاتورة ضريبية |
| `simplified-mixed-vat` | بنود بالنسبة الأساسية ونسبة الصفر ومعفاة |
| `simplified-decimal-quantity` | كمية عشرية (12.5 لترًا) |
| `simplified-discounts` | خصومات ورسوم على البنود وعلى الفاتورة |
| `simplified-discount-mixed-vat` | خصم بنسبة مئوية على فئتين من الضريبة |
| `simplified-taxed-delivery` | توصيل خاضع للضريبة لسلع بنسبة الصفر |
| `standard-charge-percent` | خصم ورسم بنسبة مئوية على الفاتورة |
| `standard-export` | فاتورة تصدير |
| `simplified-summary` | ملخص فاتورة لمدة |
| `standard-prepayment` | فاتورة ضريبية لدفعة مقدمة |
| `simplified-prepayment` | فاتورة مبسطة لدفعة مقدمة |
| `standard-after-prepayment` | فاتورة نهائية خُصمت منها دفعة مقدمة |
| `simplified-after-prepayments` | فاتورة نهائية خُصمت منها ثلاث دفعات بنسب ضريبة مختلفة |
| `standard-usd` | فاتورة بالدولار، وهي المثال 3 في دليل الهيئة للفواتير الضريبية |
| `simplified-usd` | خصومات ورسم بالدولار |
| `standard-export-eur` | فاتورة تصدير باليورو |
| `simplified-usd-after-prepayment` | فاتورة نهائية بالدولار خُصمت منها دفعة مقدمة |

</div>

- نجحت كل العينات في فحوص XSD و EN 16931 و KSA و PIH. وتفحص الأداة رمز الاستجابة السريعة والتوقيع في الفواتير المبسطة فقط، ونجحت فيهما أيضًا.
- تعطي قواعد الهيئة تنبيهًا واحدًا للعينات المبسطة، وهو `BR-KSA-98` (الإرسال خلال 24 ساعة)، لأن تواريخ العينات ثابتة.
- وُقّعت الفواتير بشهادة اختبار مؤقتة ننشئها بأنفسنا، وليست من الهيئة. فالمفتاح الذي يأتي مع الأداة 3.4.9 لا يوافق الشهادة التي معه، ويكتشف السكربت ذلك وينشئ شهادة أخرى.
- تطلب الهيئة Java من 11 إلى 14، لأن الإصدارات الأحدث لا تدعم secp256k1، فترفض الأداة عليها كل التواقيع. ومع هذه الإصدارات يجعل السكربت Java يستعمل مكتبة Bouncy Castle الموجودة في الأداة نفسها. ونجحت العينات الاثنتا عشرة الأولى على Java 11 أيضًا.

ولتعيد الفحص بنفسك، نزّل الأداة ثم شغّل:

```sh
npm run check:zatca-sdk -- --sdk path/to/zatca-einvoicing-sdk-Java-238-R3.4.9 --java path/to/bin/java
```

## الفحص في بوابة المطورين

ينفّذ السكربت [`scripts/zatca-sandbox-check.mjs`](scripts/zatca-sandbox-check.mjs) خطوات التسجيل والإرسال كلها في بوابة المطورين عند الهيئة (sandbox)، ببيانات مختلقة. وهذه نتيجة 21 ديسمبر 2026: **نجحت كل خطوة، ودون أي تنبيه.**

<div dir="rtl">

| الخطوة | النتيجة |
| --- | --- |
| شهادة الامتثال لطلب أنشأته `createCsr` | صدرت |
| فحوص الامتثال: فاتورة وإشعار دائن وإشعار مدين، مبسطة وضريبية (6 ملفات) | نجحت، HTTP 200 |
| شهادة الإنتاج | صدرت |
| إرسال فاتورة مبسطة | `REPORTED` |
| اعتماد فاتورة ضريبية | `CLEARED`، وعادت الفاتورة مختومة |

</div>

- تصدر شهادة الامتثال لطلب المكتبة نفسه، وتوقيعات الملفات الستة صحيحة بها.
- أما شهادة الإنتاج فتعيد البوابة بدلها شهادة اختبار ثابتة (الرقم الضريبي 399999999900003)، وهي لا توافق مفتاح الطلب. وقد قبلت البوابة الفواتير مع ذلك. فالخطوتان الأخيرتان تفحصان الاتصال ومحتوى الفاتورة، ولا تفحصان توقيعًا بشهادة إنتاج حقيقية.
- تحتاج بيئة المحاكاة وبيئة الإنتاج إلى رمز OTP حقيقي من حساب مكلّف في منصة فاتورة، ولذلك **لم تُجرَّبا**.

## تطوير المكتبة

```sh
npm install
npm run typecheck
npm test
npm run check:zatca-sdk -- --sdk path/to/sdk
npm run check:zatca-sandbox
```

يحتاج الأمر الرابع إلى Java وإلى أداة الهيئة، ويتصل الأمر الخامس ببوابة المطورين ببيانات مختلقة.

## الرخصة

[MIT](LICENSE) © Seif Eddine Amireche
