// Writes the sample invoices as pages to print, each with its XML and the content of its QR code next to it.
// Usage: node scripts/print-samples.mjs <folder>   (after `npm run build`)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GENESIS_PIH, invoiceHtml, signInvoice } from '../dist/index.js';
import { samples, seller } from './samples.mjs';
import { createTestCertificate } from './test-certificate.mjs';

const folder = process.argv[2];
if (!folder) {
  console.error('Usage: node scripts/print-samples.mjs <folder>');
  process.exit(1);
}
mkdirSync(folder, { recursive: true });
const signer = createTestCertificate();
const now = new Date('2026-12-20T12:00:00Z');
let pages = 0;
for (const [name, sample] of Object.entries(samples)) {
  const input = { issueDate: '2026-12-20', issueTime: '10:15:00', seller, ...sample };
  const { qr, xml } = signInvoice({ ...input, icv: 1, pih: GENESIS_PIH }, signer, { now });
  for (const format of ['a4', 'receipt']) {
    const path = join(folder, `${name}-${format}`);
    writeFileSync(`${path}.html`, invoiceHtml(input, { qr, format, now }));
    writeFileSync(`${path}.txt`, qr);
    writeFileSync(`${path}.xml`, xml);
    pages++;
  }
}
console.log(`${pages} pages in ${folder}`);
