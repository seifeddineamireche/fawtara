import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChainError, InvoiceChain, type ChainEntry, type ChainInvoice, type ChainStore } from '../src/chain.js';
import { GENESIS_PIH } from '../src/codes.js';
import { FileChainStore } from '../src/file-store.js';
import { signInvoice } from '../src/invoice.js';
import { InvoiceValidationError } from '../src/validate.js';
import { makeTestSigner, NOW, pick, simplifiedInvoice, standardInvoice, type TestSigner } from './helpers.js';

const HASH = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const UUID = '8e6000cf-1a98-4174-b3e7-b5d5954bc10d';
const now = { now: NOW };

class MemoryStore implements ChainStore {
  entries: ChainEntry[] = [];
  async last(): Promise<ChainEntry | undefined> {
    return this.entries.at(-1);
  }
  async append(entry: ChainEntry): Promise<boolean> {
    if (this.entries.some((e) => e.icv === entry.icv)) return false;
    this.entries.push(entry);
    return true;
  }
}

/** Reads every invoice again from its XML and checks that the chain has no gap and no wrong link. */
function checkChain(entries: ChainEntry[]): ChainInvoice[] {
  const [first, ...rest] = entries;
  assert.equal(first!.invoice, undefined);
  let previous = first!;
  return rest.map((entry) => {
    const invoice = entry.invoice!;
    const xml = invoice.xml.replace(/>\s+</g, '><');
    assert.equal(entry.icv, previous.icv + 1);
    assert.equal(invoice.icv, entry.icv);
    assert.equal(invoice.pih, previous.invoiceHash);
    assert.equal(pick(xml, /<cbc:ID>ICV<\/cbc:ID><cbc:UUID>(\d+)</), String(entry.icv));
    assert.equal(pick(xml, /<cbc:ID>PIH<\/cbc:ID>.*?mimeCode="text\/plain">([^<]+)</), previous.invoiceHash);
    assert.equal(pick(xml, /Id="invoiceSignedData".*?<ds:DigestValue>([^<]+)</), entry.invoiceHash);
    assert.equal(invoice.invoiceHash, entry.invoiceHash);
    previous = entry;
    return invoice;
  });
}

let signer: TestSigner;
let root: string;
let folders = 0;
let folder: string;

before(() => {
  signer = makeTestSigner();
  root = mkdtempSync(join(tmpdir(), 'fawtara-chain-'));
});
after(() => rmSync(root, { recursive: true, force: true }));
beforeEach(() => {
  folder = join(root, `unit-${++folders}`);
});

async function readAll(store: FileChainStore, from = 0): Promise<ChainEntry[]> {
  const last = (await store.last())!;
  return Promise.all(Array.from({ length: last.icv - from + 1 }, async (_, i) => (await store.get(from + i))!));
}

describe('InvoiceChain', () => {
  it('counts all kinds of documents in one chain, from 1', async () => {
    const store = new MemoryStore();
    const chain = new InvoiceChain(store);
    await chain.start();
    const first = await chain.sign(simplifiedInvoice({ number: 'A-1' }), signer, now);
    const second = await chain.sign(standardInvoice({ number: 'A-2' }), signer, now);
    const third = await chain.sign(
      simplifiedInvoice({ number: 'A-3', type: 'credit-note', billingReference: 'A-1', noteReason: 'Returned' }),
      signer,
      now,
    );
    assert.deepEqual([first.icv, second.icv, third.icv], [1, 2, 3]);
    assert.deepEqual([first.pih, second.pih, third.pih], [GENESIS_PIH, first.invoiceHash, second.invoiceHash]);
    assert.deepEqual([first.kind, second.kind, second.number], ['simplified', 'standard', 'A-2']);
    assert.deepEqual(checkChain(store.entries), [first, second, third]);
    assert.deepEqual((await chain.last())!.invoice, third);
  });

  it('signs the same document as signInvoice', async () => {
    const chain = new InvoiceChain(new MemoryStore());
    await chain.start({ icv: 41, invoiceHash: HASH });
    // The values of the chain win, also when plain JavaScript passes others.
    const { signature, xml, qr, icv, pih, number, kind, ...rest } = await chain.sign(simplifiedInvoice({ uuid: UUID, icv: 7 }), signer, now);
    const expected = signInvoice(simplifiedInvoice({ uuid: UUID, icv: 42, pih: HASH }), signer, now);
    assert.deepEqual(rest, { invoiceHash: expected.invoiceHash, uuid: UUID, totals: expected.totals, warnings: expected.warnings });
    assert.deepEqual([icv, pih], [42, HASH]);
  });

  it('continues after the last invoice of other software', async () => {
    const store = new MemoryStore();
    const chain = new InvoiceChain(store);
    await chain.start({ icv: 120, invoiceHash: HASH });
    const invoice = await chain.sign(simplifiedInvoice(), signer, now);
    assert.deepEqual([invoice.icv, invoice.pih], [121, HASH]);
    checkChain(store.entries);
  });

  it('starts once, and does not sign before', async () => {
    const store = new MemoryStore();
    const chain = new InvoiceChain(store);
    assert.equal(await chain.last(), undefined);
    await assert.rejects(chain.sign(simplifiedInvoice(), signer, now), { name: 'ChainError', message: /has not started/ });
    assert.equal(store.entries.length, 0);
    await chain.start();
    await chain.sign(simplifiedInvoice(), signer, now);
    for (const again of [undefined, { icv: 0, invoiceHash: GENESIS_PIH }, { icv: 500, invoiceHash: HASH }]) {
      await assert.rejects(chain.start(again), { name: 'ChainError', message: /already started/ });
    }
    assert.equal(store.entries.length, 2);
  });

  it('refuses a wrong start', async () => {
    const store = new MemoryStore();
    const chain = new InvoiceChain(store);
    for (const icv of [-1, 1.5, Number.NaN, 2 ** 53, '3' as unknown as number]) {
      await assert.rejects(chain.start({ icv, invoiceHash: HASH }), /counter value/);
    }
    // Hex, a hash that is too short, and nothing.
    for (const invoiceHash of ['ab'.repeat(32), 'AAAA', '', undefined as unknown as string]) {
      await assert.rejects(chain.start({ icv: 1, invoiceHash }), /SHA-256 hash in base64/);
    }
    assert.equal(store.entries.length, 0);
  });

  it('uses no counter value for an invoice that is not valid', async () => {
    const store = new MemoryStore();
    const chain = new InvoiceChain(store);
    await chain.start();
    const bad = chain.sign(simplifiedInvoice({ lines: [] }), signer, now);
    const good = chain.sign(simplifiedInvoice(), signer, now);
    await assert.rejects(bad, InvoiceValidationError);
    assert.equal((await good).icv, 1);
    checkChain(store.entries);
  });

  it('signs calls that are made at the same time one after the other, in their order', async () => {
    const store = new MemoryStore();
    const chain = new InvoiceChain(store);
    await chain.start();
    const numbers = Array.from({ length: 12 }, (_, i) => `P-${i + 1}`);
    const append = store.append.bind(store);
    let calls = 0;
    store.append = async (entry) => {
      calls++;
      return append(entry);
    };
    const invoices = await Promise.all(numbers.map((number) => chain.sign(simplifiedInvoice({ number }), signer, now)));
    assert.deepEqual(invoices.map((i) => [i.number, i.icv]), numbers.map((number, i) => [number, i + 1]));
    // No invoice was signed twice.
    assert.equal(calls, 12);
    checkChain(store.entries);
  });

  it('signs again when another process took the counter value', async () => {
    const store = new MemoryStore();
    const [ours, theirs] = [new InvoiceChain(store), new InvoiceChain(store)];
    await ours.start();
    const append = store.append.bind(store);
    let interrupted = false;
    store.append = async (entry) => {
      if (!interrupted) {
        interrupted = true;
        await theirs.sign(simplifiedInvoice({ number: 'THEIRS' }), signer, now);
      }
      return append(entry);
    };
    const invoice = await ours.sign(simplifiedInvoice({ number: 'OURS' }), signer, now);
    assert.equal(invoice.icv, 2);
    assert.deepEqual(checkChain(store.entries).map((i) => i.number), ['THEIRS', 'OURS']);
  });

  it('gives no invoice when it could not be saved', async () => {
    const store = new MemoryStore();
    const chain = new InvoiceChain(store);
    await chain.start();
    const append = store.append.bind(store);
    store.append = async () => {
      throw new Error('disk full');
    };
    await assert.rejects(chain.sign(simplifiedInvoice(), signer, now), /disk full/);
    store.append = append;
    assert.equal((await chain.sign(simplifiedInvoice(), signer, now)).icv, 1);
    checkChain(store.entries);
  });

  it('stops when a store does not work as it should', async () => {
    const store = new MemoryStore();
    const chain = new InvoiceChain(store);
    await chain.start();
    let calls = 0;
    store.append = async () => {
      calls++;
      return false;
    };
    await assert.rejects(chain.sign(simplifiedInvoice(), signer, now), { name: 'ChainError', message: /refused the counter value 1/ });
    store.append = (async () => {
      calls++;
    }) as unknown as ChainStore['append'];
    await assert.rejects(chain.sign(simplifiedInvoice(), signer, now), { name: 'ChainError', message: /true or false/ });
    assert.equal(calls, 2);
  });
});

describe('FileChainStore', () => {
  it('keeps the whole invoice for the next start of the program', async () => {
    const chain = new InvoiceChain(new FileChainStore(folder));
    assert.equal(await chain.last(), undefined);
    await chain.start();
    const first = await chain.sign(simplifiedInvoice({ number: 'F-1' }), signer, now);

    const store = new FileChainStore(folder);
    const next = new InvoiceChain(store);
    assert.deepEqual((await next.last())!.invoice, first);
    await assert.rejects(next.start(), /already started/);
    const second = await next.sign(simplifiedInvoice({ number: 'F-2' }), signer, now);
    assert.deepEqual(checkChain(await readAll(store)), [first, second]);
    assert.equal(await store.get(3), undefined);
    assert.deepEqual(readdirSync(join(folder, '0000')), ['0000000.json', '0000001.json', '0000002.json']);
  });

  it('refuses a second entry with the same counter value and keeps the first', async () => {
    const store = new FileChainStore(folder);
    assert.equal(await store.append({ icv: 1, invoiceHash: HASH }), true);
    assert.equal(await store.append({ icv: 1, invoiceHash: GENESIS_PIH }), false);
    assert.deepEqual(await store.last(), { icv: 1, invoiceHash: HASH });
    assert.deepEqual(readdirSync(join(folder, '0000')), ['0000001.json']);
  });

  it('finds the last entry across folders, and by number instead of by name', async () => {
    const store = new FileChainStore(folder);
    const chain = new InvoiceChain(store);
    await chain.start({ icv: 998, invoiceHash: HASH });
    for (let i = 0; i < 3; i++) await chain.sign(simplifiedInvoice(), signer, now);
    assert.deepEqual(readdirSync(folder), ['0000', '0001']);
    checkChain(await readAll(store, 998));
    // More digits than the names are padded to, and more than the folder names are.
    await store.append({ icv: 9_999_999, invoiceHash: HASH });
    await store.append({ icv: 10_000_000, invoiceHash: HASH });
    assert.equal((await store.last())!.icv, 10_000_000);
    // The process stopped after it made the folder, before it saved the entry.
    mkdirSync(join(folder, '10001'));
    writeFileSync(join(folder, '10000', 'b1946ac9.tmp'), '{"icv":');
    writeFileSync(join(folder, 'notes.txt'), '');
    assert.equal((await store.last())!.icv, 10_000_000);
  });

  it('stops at a damaged file instead of using its counter value again', async () => {
    const store = new FileChainStore(folder);
    const chain = new InvoiceChain(store);
    await chain.start();
    await chain.sign(simplifiedInvoice(), signer, now);
    const path = join(folder, '0000', '0000001.json');
    const good = readFileSync(path, 'utf8');
    for (const bad of ['', good.slice(0, 200), 'null', '{}', good.replace('"icv": 1', '"icv": 2')]) {
      writeFileSync(path, bad);
      await assert.rejects(chain.sign(simplifiedInvoice(), signer, now), (e: unknown) => e instanceof ChainError && e.message.includes(path));
    }
    writeFileSync(path, good);
    assert.equal((await chain.sign(simplifiedInvoice(), signer, now)).icv, 2);
  });

  it('does not take another folder when the program changes its working directory', () => {
    const store = new FileChainStore('data/pos-1');
    assert.equal(store.directory, resolve('data/pos-1'));
  });
});

describe('FileChainStore with several processes', () => {
  const worker = fileURLToPath(new URL('./chain-worker.js', import.meta.url));

  function start(name: string, count: number) {
    const child = spawn(process.execPath, [worker, folder, join(root, 'signer.json'), name, String(count)]);
    let output = '';
    let errors = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (errors += data));
    const done = new Promise<{ code: number | null; output: string; errors: string }>((resolveDone) =>
      child.on('close', (code) => resolveDone({ code, output, errors })),
    );
    return { child, done, printed: () => output };
  }

  before(() => {
    const { certificate, privateKey } = signer;
    writeFileSync(join(root, 'signer.json'), JSON.stringify({ certificate, privateKey }));
  });

  it('gives each counter value to one process only', async () => {
    const store = new FileChainStore(folder);
    await new InvoiceChain(store).start();
    const results = await Promise.all(['X', 'Y', 'Z'].map((name) => start(name, 10).done));
    for (const { code, errors } of results) assert.equal(code, 0, errors);
    const invoices = checkChain(await readAll(store));
    assert.equal(invoices.length, 30);
    const printed = results.flatMap((r) => r.output.trim().split('\n')).sort();
    assert.deepEqual(printed, invoices.map((i) => `${i.number} ${i.icv}`).sort());
  });

  it('goes on without a gap after a process was killed', async () => {
    const store = new FileChainStore(folder);
    const chain = new InvoiceChain(store);
    await chain.start();
    for (const name of ['K1', 'K2', 'K3']) {
      const { child, done, printed } = start(name, 100_000);
      while (printed().split('\n').length < 6 && child.exitCode === null) await new Promise((r) => setTimeout(r, 1));
      child.kill('SIGKILL');
      const { output, errors } = await done;
      assert.equal(errors, '');
      // Every invoice that the program received is saved.
      const saved = new Set(checkChain(await readAll(store)).map((i) => `${i.number} ${i.icv}`));
      for (const line of output.split('\n').slice(0, -1)) assert.ok(saved.has(line), line);
    }
    const before = (await chain.last())!.icv;
    assert.equal((await chain.sign(simplifiedInvoice(), signer, now)).icv, before + 1);
    checkChain(await readAll(store));
  });
});
