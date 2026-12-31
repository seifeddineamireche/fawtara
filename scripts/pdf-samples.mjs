// Puts the XML of each sample in the PDF that a browser made of its page: <name>.pdf becomes <name>.a3.pdf.
// Usage: node scripts/pdf-samples.mjs <folder>   (after scripts/print-samples.mjs and a browser)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { invoicePdf } from '../dist/index.js';

const folder = process.argv[2];
if (!folder) {
  console.error('Usage: node scripts/pdf-samples.mjs <folder>');
  process.exit(1);
}
const names = readdirSync(folder).filter((file) => file.endsWith('.pdf') && !file.endsWith('.a3.pdf'));
for (const file of names) {
  const path = join(folder, file.slice(0, -'.pdf'.length));
  writeFileSync(`${path}.a3.pdf`, invoicePdf(readFileSync(`${path}.pdf`), readFileSync(`${path}.xml`, 'utf8')));
}
console.log(`${names.length} PDF/A-3 files in ${folder}`);
if (names.length === 0) process.exit(1);
