#!/usr/bin/env node
// Signs sample invoices with fawtara and validates each one with the official ZATCA SDK.
//
// Usage:
//   npm run check:zatca-sdk -- --sdk <path to the extracted zatca-envoice-sdk-* folder>
//
// Needs Java 11 to 14 (newer Java versions cannot verify secp256k1 signatures). Set JAVA_HOME or
// pass --java <path to java>. The SDK is downloaded from ZATCA's developer portal:
// https://sandbox.zatca.gov.sa/downloadSDK
// Everything runs locally; nothing is sent anywhere.

import { spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { signInvoice, parseCertificate, GENESIS_PIH } from '../dist/index.js';
import { createTestCertificate } from './test-certificate.mjs';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const sdkDir = resolve(arg('sdk') ?? process.env.ZATCA_SDK_DIR ?? '');
const outDir = resolve(arg('out') ?? '.zatca-sdk-check');
const apps = join(sdkDir, 'Apps');
if (!existsSync(apps)) {
  console.error(`ZATCA SDK not found at "${sdkDir}". Pass --sdk <folder> or set ZATCA_SDK_DIR.`);
  process.exit(2);
}
// SDK 3.0.x ships cli-<v>-jar-with-dependencies.jar and a cert password; 3.4.x ships zatca-einvoicing-sdk-<v>.jar.
const globalJson = JSON.parse(readFileSync(join(apps, 'global.json'), 'utf8'));
const version = globalJson.version;
const jar = readdirSync(apps).find((f) => f.endsWith('.jar'));
const data = (...p) => join(sdkDir, 'Data', ...p);
const rulesDir = data('Rules', readdirSync(data('Rules')).find((f) => f.toLowerCase() === 'schematrons'));
mkdirSync(outDir, { recursive: true });

const config = {
  xsdPath: data('Schemas', 'xsds', 'UBL2.1', 'xsd', 'maindoc', 'UBL-Invoice-2.1.xsd'),
  enSchematron: join(rulesDir, 'CEN-EN16931-UBL.xsl'),
  zatcaSchematron: join(rulesDir, readdirSync(rulesDir).find((f) => f.includes('ZATCA'))),
  certPath: data('Certificates', 'cert.pem'),
  privateKeyPath: data('Certificates', 'ec-secp256k1-priv-key.pem'),
  pihPath: data('PIH', 'pih.txt'),
  ...(globalJson.certPassword ? { certPassword: globalJson.certPassword } : {}),
  inputPath: data('Input'),
  usagePathFile: join(sdkDir, 'Configuration', 'usage.txt'),
};
// Use the SDK's sample certificate and key when they belong together. In SDK 3.4.x they do not
// (the sample key does not match the sample certificate), so a throwaway self-signed certificate
// is generated, and the SDK is pointed at it: it checks the signer details against the
// certificate in its configuration.
const sdkSigner = {
  certificate: readFileSync(config.certPath, 'utf8'),
  privateKey: readFileSync(config.privateKeyPath, 'utf8'),
};
const sdkPairMatches = (() => {
  try {
    const cert = parseCertificate(sdkSigner.certificate);
    const key = createPublicKey(loadKey(sdkSigner.privateKey)).export({ type: 'spki', format: 'der' });
    return key.equals(cert.publicKey);
  } catch {
    return false;
  }
})();
let signer = sdkSigner;
if (sdkPairMatches) {
  console.log('Signing with the SDK sample certificate.');
} else {
  signer = createTestCertificate();
  config.certPath = join(outDir, 'test-cert.pem');
  config.privateKeyPath = join(outDir, 'test-key.pem');
  writeFileSync(config.certPath, signer.certificate);
  writeFileSync(config.privateKeyPath, loadKey(signer.privateKey).export({ type: 'sec1', format: 'der' }).toString('base64'));
  console.log('The SDK sample key does not match its certificate: signing with a throwaway self-signed certificate.');
}
const configPath = join(outDir, 'config.json');
writeFileSync(configPath, JSON.stringify(config, null, 2));

function loadKey(text) {
  if (text.includes('-----BEGIN')) return createPrivateKey(text);
  const der = Buffer.from(text.replace(/\s+/g, ''), 'base64');
  try {
    return createPrivateKey({ key: der, format: 'der', type: 'sec1' });
  } catch {
    return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  }
}

// Sample data. The seller VAT number matches the SDK's sample certificate.
const seller = {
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
const businessBuyer = {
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
const base = { issueDate: '2026-12-20', issueTime: '10:15:00', icv: 1, pih: GENESIS_PIH, seller };
const goods = [
  { name: 'حاسوب محمول', quantity: 1, unitPrice: '3500.00' },
  { name: 'فأرة لاسلكية', quantity: 3, unitPrice: '45.50' },
];

const cases = {
  'simplified-invoice': { ...base, kind: 'simplified', number: 'SME-0001', lines: goods },
  'standard-invoice': {
    ...base,
    kind: 'standard',
    number: 'STD-0001',
    buyer: businessBuyer,
    supplyDate: '2026-12-20',
    paymentMeansCode: '42',
    lines: goods,
  },
  'simplified-credit-note': {
    ...base,
    kind: 'simplified',
    type: 'credit-note',
    number: 'SME-CN-0001',
    billingReference: 'SME-0001',
    noteReason: 'إرجاع فأرة لاسلكية',
    paymentMeansCode: '10',
    lines: [{ name: 'فأرة لاسلكية', quantity: 1, unitPrice: '45.50' }],
  },
  'standard-debit-note': {
    ...base,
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
    ...base,
    kind: 'simplified',
    number: 'SME-0002',
    lines: [
      { name: 'خدمة صيانة', quantity: 2, unitPrice: '150.00' },
      { name: 'دواء', quantity: 4, unitPrice: '12.25', vatCategory: 'Z', exemptionReasonCode: 'VATEX-SA-35' },
      { name: 'خدمة مالية', quantity: 1, unitPrice: '20.00', vatCategory: 'E', exemptionReasonCode: 'VATEX-SA-29' },
    ],
  },
  'simplified-decimal-quantity': {
    ...base,
    kind: 'simplified',
    number: 'SME-0003',
    lines: [{ name: 'وقود (لتر)', quantity: '12.5', unitPrice: '2.18', unitCode: 'LTR' }],
  },
};

const javaBin = arg('java') ?? (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java');
const javaVersion = spawnSync(javaBin, ['-version'], { encoding: 'utf8' }).stderr?.split(/\r?\n/)[0] ?? 'unknown';
console.log(`Java: ${javaVersion}`);
const env = { ...process.env, SDK_CONFIG: configPath, FATOORA_HOME: `${apps}${process.platform === 'win32' ? '\\' : '/'}` };
const javaArgs = ['-Djdk.module.illegalAccess=deny', '-Dfile.encoding=UTF-8', '-jar', join(apps, jar), '--globalVersion', version];
if (config.certPassword) javaArgs.push('-certpassword', config.certPassword);
const results = [];
for (const [name, input] of Object.entries(cases)) {
  const signed = signInvoice(input, signer, { now: new Date('2026-12-21T00:00:00Z') });
  const file = join(outDir, `${name}.xml`);
  writeFileSync(file, signed.xml, 'utf8');
  const run = spawnSync(javaBin, [...javaArgs, '-validate', '-invoice', file], { env, encoding: 'utf8', cwd: outDir });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const stages = [...output.matchAll(/\[(\w+)\] validation result : (\w+)/g)].map((m) => `${m[1]}=${m[2]}`);
  const global = /GLOBAL VALIDATION RESULT = (\w+)/.exec(output)?.[1] ?? 'UNKNOWN';
  const messages = output
    .split(/\r?\n/)
    .filter((l) => /CODE :|WARNING|ERROR/.test(l) && !/errors :|warnings :/.test(l))
    .map((l) => l.replace(/^.*?(CODE :)/, '$1').trim());
  results.push({ name, global, stages, messages });
}

console.log(`ZATCA SDK ${version} (${jar})\n`);
for (const r of results) {
  console.log(`${r.global === 'PASSED' ? 'PASS' : 'FAIL'}  ${r.name.padEnd(28)} ${r.stages.join(' ')}`);
  for (const m of r.messages) console.log(`      ${m}`);
}
const failed = results.filter((r) => r.global !== 'PASSED');
console.log(`\n${results.length - failed.length}/${results.length} invoices passed the official ZATCA SDK validation.`);
process.exit(failed.length > 0 ? 1 : 0);
