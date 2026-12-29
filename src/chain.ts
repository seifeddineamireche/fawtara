import { GENESIS_PIH } from './codes.js';
import { signInvoice } from './invoice.js';
import type { InvoiceInput, InvoiceKind, SignedInvoice, Signer, SignOptions } from './types.js';

/** An invoice signed by an InvoiceChain, with its place in the chain. */
export interface ChainInvoice extends SignedInvoice {
  /** Invoice counter value (KSA-16). */
  icv: number;
  /** Hash of the previous invoice (KSA-13). */
  pih: string;
  /** Invoice number (BT-1). */
  number: string;
  /** Simplified invoices are reported, standard ones are cleared. */
  kind: InvoiceKind;
}

/** What a ChainStore keeps for each counter value. */
export interface ChainEntry {
  icv: number;
  /** Hash of the invoice, which is the PIH of the next one. */
  invoiceHash: string;
  /** Missing in the entry that starts the chain. */
  invoice?: ChainInvoice;
}

/** Where an InvoiceChain keeps its entries, for one e-invoicing unit. */
export interface ChainStore {
  /** The entry with the highest counter value, or undefined when there is none. */
  last(): Promise<ChainEntry | undefined>;
  /**
   * Saves an entry for good, the whole of it or nothing, and returns true. When there is already an entry with this
   * counter value, it changes nothing and returns false: another process was faster.
   */
  append(entry: ChainEntry): Promise<boolean>;
}

export class ChainError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ChainError';
  }
}

/** Base64 of a SHA-256 hash: 32 bytes. */
const SHA256_BASE64 = /^[A-Za-z0-9+/]{43}=$/;

/**
 * Signs the invoices of one e-invoicing unit and keeps their counter (ICV) and previous invoice hash (PIH). ZATCA wants
 * one chain per unit, for all kinds of invoices and notes, without gaps and without using a counter value twice.
 */
export class InvoiceChain {
  private readonly store: ChainStore;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(store: ChainStore) {
    this.store = store;
  }

  /**
   * Starts the chain of a new unit. For a unit that already issued invoices, give the counter value and the hash of the
   * last one. Call it once: it throws when the chain has already started, because ZATCA does not allow a counter reset.
   */
  async start(lastInvoice: { icv: number; invoiceHash: string } = { icv: 0, invoiceHash: GENESIS_PIH }): Promise<void> {
    const { icv, invoiceHash } = lastInvoice;
    if (!Number.isSafeInteger(icv) || icv < 0) throw new ChainError('The counter value must be a non-negative integer.');
    if (invoiceHash !== GENESIS_PIH && !SHA256_BASE64.test(invoiceHash)) {
      throw new ChainError('The invoice hash must be a SHA-256 hash in base64.');
    }
    if ((await this.store.last()) || !(await this.append({ icv, invoiceHash }))) {
      throw new ChainError('The chain has already started, and its counter cannot be reset.');
    }
  }

  /** The entry with the highest counter value, or undefined when the chain has not started. */
  last(): Promise<ChainEntry | undefined> {
    return this.store.last();
  }

  /**
   * Signs the next invoice, and saves it before returning it. An invoice that is not valid throws
   * InvoiceValidationError and uses no counter value. Calls made at the same time are signed one after the other.
   */
  sign(input: Omit<InvoiceInput, 'icv' | 'pih'>, signer: Signer, options: SignOptions = {}): Promise<ChainInvoice> {
    const result = this.queue.then(() => this.signNext(input, signer, options));
    this.queue = result.catch(() => {});
    return result;
  }

  private async signNext(input: Omit<InvoiceInput, 'icv' | 'pih'>, signer: Signer, options: SignOptions): Promise<ChainInvoice> {
    let last = await this.store.last();
    if (!last) throw new ChainError('The chain has not started. Call start() once for a new unit.');
    for (;;) {
      const icv = last.icv + 1;
      const pih = last.invoiceHash;
      const signed = signInvoice({ ...input, icv, pih }, signer, options);
      const invoice: ChainInvoice = { ...signed, icv, pih, number: input.number, kind: input.kind };
      if (await this.append({ icv, invoiceHash: invoice.invoiceHash, invoice })) return invoice;
      // Another process took this counter value: sign again, after its invoice.
      last = await this.store.last();
      if (!last || last.icv < icv) {
        throw new ChainError(`The store refused the counter value ${icv}, but has no entry for it.`);
      }
    }
  }

  private async append(entry: ChainEntry): Promise<boolean> {
    const saved: unknown = await this.store.append(entry);
    // Without this check, a store that forgets to return true would save the same invoice again and again.
    if (typeof saved !== 'boolean') throw new ChainError('The append() of a store must return true or false.');
    return saved;
  }
}
