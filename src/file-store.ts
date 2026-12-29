import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readdir, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { ChainError, type ChainEntry, type ChainStore } from './chain.js';

const ENTRIES_PER_FOLDER = 1000;

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

/** The numbers in the file names of a folder, from high to low. A folder that does not exist has none. */
async function numbersIn(folder: string, pattern: RegExp): Promise<number[]> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return [];
    throw error;
  }
  return names.flatMap((name) => pattern.exec(name)?.[1] ?? []).map(Number).sort((a, b) => b - a);
}

/**
 * Makes sure that the new names in a folder survive a power cut, and those of the folders above it, up to the parent of
 * the first one that was created.
 */
async function syncNames(folder: string, firstCreated: string | undefined): Promise<void> {
  const top = firstCreated === undefined ? folder : dirname(firstCreated);
  for (let current = folder; current.length >= top.length; current = dirname(current)) {
    const handle = await open(current, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (current === dirname(current)) return;
  }
}

/**
 * Keeps the chain of one e-invoicing unit in a folder, with one JSON file per invoice. Several processes on the same
 * computer can use the folder at the same time.
 */
export class FileChainStore implements ChainStore {
  readonly directory: string;

  /** Each unit needs a folder of its own. */
  constructor(directory: string) {
    this.directory = resolve(directory);
  }

  async last(): Promise<ChainEntry | undefined> {
    for (const folder of await numbersIn(this.directory, /^(\d+)$/)) {
      // A folder is empty when the process stopped before it saved the first entry.
      const [icv] = await numbersIn(this.folder(folder), /^(\d+)\.json$/);
      if (icv !== undefined) return this.get(icv);
    }
    return undefined;
  }

  /** The entry with this counter value, or undefined when there is none. */
  async get(icv: number): Promise<ChainEntry | undefined> {
    const path = this.path(icv);
    let entry: ChainEntry;
    try {
      entry = JSON.parse(await readFile(path, 'utf8')) as ChainEntry;
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined;
      throw new ChainError(`Could not read ${path}.`, { cause: error });
    }
    if (entry?.icv !== icv || typeof entry.invoiceHash !== 'string') throw new ChainError(`${path} is damaged.`);
    return entry;
  }

  async append(entry: ChainEntry): Promise<boolean> {
    const path = this.path(entry.icv);
    const folder = this.folder(Math.floor(entry.icv / ENTRIES_PER_FOLDER));
    const firstCreated = await mkdir(folder, { recursive: true });
    // A link gives the finished file its name in one step, and fails when the name is taken.
    const temporary = join(folder, `${randomUUID()}.tmp`);
    const file = await open(temporary, 'wx');
    try {
      await file.writeFile(`${JSON.stringify(entry, null, 2)}\n`, 'utf8');
      await file.sync();
      try {
        await link(temporary, path);
      } catch (error) {
        if (errorCode(error) === 'EEXIST') return false;
        throw new ChainError(`Could not save ${path}. The disk must support hard links, as NTFS, ext4 and APFS do.`, { cause: error });
      }
      // Windows cannot open a folder to sync it. There, the names of a file are synced with the file.
      if (process.platform === 'win32') await file.sync();
      else await syncNames(folder, firstCreated);
      return true;
    } finally {
      await file.close();
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  private folder(number: number): string {
    return join(this.directory, String(number).padStart(4, '0'));
  }

  private path(icv: number): string {
    return join(this.folder(Math.floor(icv / ENTRIES_PER_FOLDER)), `${String(icv).padStart(7, '0')}.json`);
  }
}
