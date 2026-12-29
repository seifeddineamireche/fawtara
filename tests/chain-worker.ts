// Started by chain.test.ts as a separate process: signs invoices into a folder that other processes use too.
import { readFileSync } from 'node:fs';
import { InvoiceChain } from '../src/chain.js';
import { FileChainStore } from '../src/file-store.js';
import type { Signer } from '../src/types.js';
import { NOW, simplifiedInvoice } from './helpers.js';

const [folder, signerFile, name, count] = process.argv.slice(2) as [string, string, string, string];
const chain = new InvoiceChain(new FileChainStore(folder));
const signer = JSON.parse(readFileSync(signerFile, 'utf8')) as Signer;
for (let i = 1; i <= Number(count); i++) {
  const invoice = await chain.sign(simplifiedInvoice({ number: `${name}-${i}` }), signer, { now: NOW });
  process.stdout.write(`${invoice.number} ${invoice.icv}\n`);
}
