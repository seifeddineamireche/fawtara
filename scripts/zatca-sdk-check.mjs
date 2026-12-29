#!/usr/bin/env node
// Signs sample invoices with fawtara and validates each one with the official ZATCA SDK.
//
// Usage:
//   npm run check:zatca-sdk -- --sdk <path to the extracted zatca-envoice-sdk-* folder>
//
// Needs Java 11 or later. Set JAVA_HOME or pass --java <path to java>.
// The SDK is downloaded from ZATCA's developer portal:
// https://sandbox.zatca.gov.sa/downloadSDK
// Everything runs locally; nothing is sent anywhere.

import { execFile, spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { signInvoice, parseCertificate, GENESIS_PIH } from '../dist/index.js';
import { createTestCertificate } from './test-certificate.mjs';
import { samples, seller } from './samples.mjs';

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

// The seller VAT number of the samples matches the SDK 3.0.x sample certificate.
const base = { issueDate: '2026-12-20', issueTime: '10:15:00', icv: 1, pih: GENESIS_PIH, seller };
const sdkCases = [
  'simplified-invoice',
  'standard-invoice',
  'simplified-credit-note',
  'standard-debit-note',
  'simplified-mixed-vat',
  'simplified-decimal-quantity',
  'simplified-discounts',
  'simplified-discount-mixed-vat',
  'simplified-taxed-delivery',
  'standard-charge-percent',
  'standard-export',
  'simplified-summary',
  'standard-prepayment',
  'simplified-prepayment',
  'standard-after-prepayment',
  'simplified-after-prepayments',
  'standard-usd',
  'simplified-usd',
  'standard-export-eur',
  'simplified-usd-after-prepayment',
];
const cases = Object.fromEntries(sdkCases.map((name) => [name, { ...base, ...samples[name] }]));

const javaBin = arg('java') ?? (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java');
const javaVersion = spawnSync(javaBin, ['-version'], { encoding: 'utf8' }).stderr?.match(/^.*version ".*$/m)?.[0] ?? 'unknown';
console.log(`Java: ${javaVersion}`);
const env = { ...process.env, SDK_CONFIG: configPath, FATOORA_HOME: `${apps}${process.platform === 'win32' ? '\\' : '/'}` };
const javaArgs = ['-Djdk.module.illegalAccess=deny', '-Dfile.encoding=UTF-8', '-jar', join(apps, jar), '--globalVersion', version];
// Java 15 and later have no secp256k1. The SDK contains Bouncy Castle, which has it: put it before Java's own EC provider.
if (Number(/"(\d+)/.exec(javaVersion)?.[1]) > 14) {
  const security = join(outDir, 'java.security');
  writeFileSync(security, 'security.provider.2=org.bouncycastle.jce.provider.BouncyCastleProvider\n');
  javaArgs.unshift(`-Djava.security.properties=${security}`);
}
if (config.certPassword) javaArgs.push('-certpassword', config.certPassword);
const runJava = (args) =>
  new Promise((done) => {
    execFile(javaBin, args, { env, encoding: 'utf8', cwd: outDir }, (error, stdout, stderr) => done(`${stdout}${stderr}`));
  });
async function check([name, input]) {
  const signed = signInvoice(input, signer, { now: new Date('2026-12-21T00:00:00Z') });
  const file = join(outDir, `${name}.xml`);
  writeFileSync(file, signed.xml, 'utf8');
  const output = await runJava([...javaArgs, '-validate', '-invoice', file]);
  const stages = [...output.matchAll(/\[(\w+)\] validation result : (\w+)/g)].map((m) => `${m[1]}=${m[2]}`);
  const global = /GLOBAL VALIDATION RESULT = (\w+)/.exec(output)?.[1] ?? 'UNKNOWN';
  const messages = output
    .split(/\r?\n/)
    .filter((l) => /CODE :|WARNING|ERROR/.test(l) && !/errors :|warnings :/.test(l))
    .map((l) => l.replace(/^.*?(CODE :)/, '$1').trim());
  return { name, global, stages, messages };
}
// Every check starts Java again, which takes a few seconds: run three at a time.
const results = [];
const queue = [...Object.entries(cases).entries()];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await check(next[1]);
  }),
);

console.log(`ZATCA SDK ${version} (${jar})\n`);
for (const r of results) {
  console.log(`${r.global === 'PASSED' ? 'PASS' : 'FAIL'}  ${r.name.padEnd(30)} ${r.stages.join(' ')}`);
  for (const m of r.messages) console.log(`      ${m}`);
}
const failed = results.filter((r) => r.global !== 'PASSED');
console.log(`\n${results.length - failed.length}/${results.length} invoices passed the official ZATCA SDK validation.`);
process.exit(failed.length > 0 ? 1 : 0);
