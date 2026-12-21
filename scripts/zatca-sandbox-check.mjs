#!/usr/bin/env node
// Runs the whole ZATCA onboarding flow with fawtara against ZATCA's developer portal (sandbox):
//   CSR -> compliance CSID -> compliance checks of the six invoice types -> production CSID
//   -> reporting of a simplified invoice -> clearance of a standard invoice.
//
// Usage: npm run check:zatca-sandbox -- [--otp 123345] [--out <folder>]
//
// It sends made-up sample invoices to https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal,
// which does not check the OTP. The key and the CSIDs are thrown away when the script ends; they
// are never written to disk.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createCsr, generateKeyPair, parseCertificate, signInvoice, ZatcaClient, ZatcaApiError, GENESIS_PIH } from '../dist/index.js';
import { samples, seller as sampleSeller } from './samples.mjs';

// The developer portal answers the production CSID request with a fixed test certificate for VAT number
// 399999999900003, and reporting and clearance only accept invoices of the VAT number in the certificate.
const seller = { ...sampleSeller, vatNumber: '399999999900003' };

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const otp = arg('otp') ?? '123345';
const outDir = resolve(arg('out') ?? '.zatca-sandbox-check');
mkdirSync(outDir, { recursive: true });
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const client = new ZatcaClient({ environment: 'sandbox' });
console.log(`ZATCA developer portal: ${client.baseUrl}\n`);

let failures = 0;
const line = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(26)} ${detail}`);
};
const printMessages = (result) => {
  for (const m of [...result.validationResults.warningMessages, ...result.validationResults.errorMessages]) {
    console.log(`      ${m.type} ${m.code}: ${m.message}`);
  }
};

// Riyadh time, one minute ago: an issue date in the future is rejected.
function riyadhNow() {
  const iso = new Date(Date.now() + 3 * 3_600_000 - 60_000).toISOString();
  return { issueDate: iso.slice(0, 10), issueTime: iso.slice(11, 19) };
}

let icv = 0;
let pih = GENESIS_PIH;
function sign(name, certificate, privateKey) {
  icv += 1;
  const signed = signInvoice({ ...samples[name], ...riyadhNow(), icv, pih, seller }, { certificate, privateKey });
  pih = signed.invoiceHash;
  writeFileSync(join(outDir, `${name}.xml`), signed.xml, 'utf8');
  return signed;
}

function describeCertificate(base64) {
  const cert = parseCertificate(base64);
  return `subject "${cert.x509.subject.replace(/\n/g, ', ')}", issuer "${cert.issuerName}"`;
}

try {
  // 1. Key and CSR.
  const { privateKey } = generateKeyPair();
  const csr = createCsr({
    privateKey,
    environment: 'sandbox',
    commonName: 'fawtara-sandbox-check',
    serialNumber: `1-Fawtara|2-${version}|3-${randomUUID()}`,
    vatNumber: seller.vatNumber,
    organizationName: seller.name,
    organizationUnit: 'Riyadh Branch',
    address: 'Riyadh 2322 King Fahd Road',
    industry: 'Retail',
  });
  writeFileSync(join(outDir, 'request.csr'), csr.pem);

  // 2. Compliance CSID.
  const compliance = await client.requestComplianceCsid({ csr, otp });
  line(compliance.dispositionMessage === 'ISSUED', 'compliance CSID', `${compliance.dispositionMessage}, ${describeCertificate(compliance.certificate)}`);

  // 3. Compliance checks, one per invoice type, signed with the compliance certificate.
  const onboarding = ['standard-invoice', 'standard-credit-note', 'standard-debit-note', 'simplified-invoice', 'simplified-credit-note', 'simplified-debit-note'];
  let compliant = true;
  for (const name of onboarding) {
    const result = await client.checkCompliance(compliance, sign(name, compliance.binarySecurityToken, privateKey));
    writeFileSync(join(outDir, `${name}.response.json`), JSON.stringify(result.body, null, 2));
    compliant &&= result.accepted;
    line(result.accepted, `check ${name}`, `HTTP ${result.httpStatus} ${result.status ?? ''} ${result.validationResults.status}`);
    printMessages(result);
  }

  if (compliant) {
    // 4. Production CSID.
    const production = await client.requestProductionCsid(compliance, compliance.requestId);
    line(production.dispositionMessage === 'ISSUED', 'production CSID', `${production.dispositionMessage}, ${describeCertificate(production.certificate)}`);

    // 5. Reporting and clearance, signed with the production certificate.
    const reported = await client.reportInvoice(production, sign('simplified-invoice', production.binarySecurityToken, privateKey));
    writeFileSync(join(outDir, 'reporting.response.json'), JSON.stringify(reported.body, null, 2));
    line(reported.accepted, 'report simplified-invoice', `HTTP ${reported.httpStatus} ${reported.status ?? ''}`);
    printMessages(reported);

    const cleared = await client.clearInvoice(production, sign('standard-invoice', production.binarySecurityToken, privateKey));
    writeFileSync(join(outDir, 'clearance.response.json'), JSON.stringify({ ...cleared.body, clearedInvoice: undefined }, null, 2));
    if (cleared.clearedInvoice) writeFileSync(join(outDir, 'standard-invoice.cleared.xml'), cleared.clearedInvoice, 'utf8');
    line(cleared.accepted && Boolean(cleared.clearedInvoice), 'clear standard-invoice', `HTTP ${cleared.httpStatus} ${cleared.status ?? ''}`);
    printMessages(cleared);
  } else {
    line(false, 'production CSID', 'skipped: a compliance check failed');
  }
} catch (error) {
  failures++;
  if (error instanceof ZatcaApiError) console.log(`FAIL  ZATCA API error (HTTP ${error.status}): ${error.message}`);
  else console.log(`FAIL  ${error instanceof Error ? error.stack : error}`);
}

console.log(`\n${failures === 0 ? 'All steps passed' : `${failures} step(s) failed`}. Files: ${outDir}`);
process.exit(failures === 0 ? 0 : 1);
