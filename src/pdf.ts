import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { TITLES } from './print.js';
import { escapeText } from './xml.js';

/** Where the file name of an invoice comes from, in chapter 14 of ZATCA's XML implementation standard. */
interface InvoiceKey {
  number: string;
  issueDate: string;
  issueTime: string;
  vatNumber: string;
}

const text = (xml: string, tag: string) =>
  new RegExp(`<cbc:${tag}(?:\\s[^>]*)?>\\s*([^<]*?)\\s*</cbc:${tag}>`)
    .exec(xml)?.[1]
    ?.replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (_, hex, decimal) => String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

function invoiceKey(xml: string): InvoiceKey {
  // The signature has IDs of its own, before the number of the invoice.
  const invoice = xml.replace(/<ext:UBLExtensions[\s>][^]*?<\/ext:UBLExtensions>/, '');
  const seller = /<cac:AccountingSupplierParty[\s>][^]*?<\/cac:AccountingSupplierParty>/.exec(invoice)?.[0] ?? '';
  const taxScheme = /<cac:PartyTaxScheme[\s>][^]*?<\/cac:PartyTaxScheme>/.exec(seller)?.[0] ?? '';
  const number = text(invoice, 'ID');
  const issueDate = text(invoice, 'IssueDate');
  const issueTime = text(invoice, 'IssueTime');
  const vatNumber = text(taxScheme, 'CompanyID');
  if (!/<Invoice[\s>]/.test(invoice) || !number || !issueDate || !issueTime || !vatNumber) {
    throw new TypeError('This is not the XML of an invoice.');
  }
  return { number, issueDate, issueTime, vatNumber };
}

/**
 * The name that ZATCA wants for the file of an invoice: the VAT number of the seller, the date and time of issue and the
 * invoice number, such as `312345678900003_20261220T101500_STD-0001.xml`.
 */
export function invoiceFileName(xml: string, extension: 'xml' | 'pdf' = 'xml'): string {
  const { number, issueDate, issueTime, vatNumber } = invoiceKey(xml);
  const time = issueTime.slice(0, 8).replaceAll(':', '');
  return `${vatNumber}_${issueDate.replaceAll('-', '')}T${time}_${number.replace(/[^A-Za-z0-9]/g, '-')}.${extension}`;
}

const NOT_FROM_CHROME = 'Only a PDF that Chrome, or another browser made from Chromium, has printed can become a PDF/A-3 file.';

const DAMAGED = 'The PDF is damaged.';

type Dictionary = Map<string, string>;

/** The end of the value that starts at `start`: a number, a name, a string, an array, a dictionary or a reference. */
function endOfValue(pdf: string, start: number): number {
  const opening = pdf[start];
  if (opening === '(') {
    for (let i = start + 1, depth = 1; i < pdf.length; i++) {
      if (pdf[i] === '\\') i++;
      else if (pdf[i] === '(') depth++;
      else if (pdf[i] === ')' && --depth === 0) return i + 1;
    }
  } else if (opening === '[' || pdf.startsWith('<<', start)) {
    const closing = opening === '[' ? ']' : '>>';
    let i = skipSpace(pdf, start + closing.length);
    while (i < pdf.length) {
      if (pdf.startsWith(closing, i)) return i + closing.length;
      i = skipSpace(pdf, endOfValue(pdf, i));
    }
  } else if (opening === '<') {
    const end = pdf.indexOf('>', start);
    if (end !== -1) return end + 1;
  } else {
    const token = /\d+ \d+ R\b|\/?[^\s()<>[\]{}/%]+/y;
    token.lastIndex = start;
    if (token.test(pdf)) return token.lastIndex;
  }
  throw new TypeError(DAMAGED);
}

function skipSpace(pdf: string, start: number): number {
  let i = start;
  while (i < pdf.length && /\s/.test(pdf[i]!)) i++;
  return i;
}

function readDictionary(pdf: string, start: number): Dictionary {
  if (!pdf.startsWith('<<', start)) throw new TypeError(DAMAGED);
  const dictionary: Dictionary = new Map();
  let i = skipSpace(pdf, start + 2);
  while (!pdf.startsWith('>>', i)) {
    const endOfKey = endOfValue(pdf, i);
    const valueStart = skipSpace(pdf, endOfKey);
    const end = endOfValue(pdf, valueStart);
    dictionary.set(pdf.slice(i, endOfKey), pdf.slice(valueStart, end));
    i = skipSpace(pdf, end);
  }
  return dictionary;
}

const writeDictionary = (dictionary: Dictionary) => `<<${[...dictionary].map(([key, value]) => `${key} ${value}`).join('\n')}>>`;

/** The text of a PDF string: `(...)` with escapes, or `<...>` with hexadecimal digits. */
function readString(value: string | undefined): string {
  if (!value) return '';
  const bytes = value.startsWith('<')
    ? Buffer.from(value.slice(1, -1), 'hex')
    : Buffer.from(
        value.slice(1, -1).replace(/\\(?:([0-7]{1,3})|\r?\n|([^]))/g, (_, octal, char) => {
          if (octal) return String.fromCharCode(parseInt(octal, 8));
          return char ? ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[char as string] ?? char) : '';
        }),
        'latin1',
      );
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return bytes.toString('latin1');
}

/** `D:20261220101500+03'00'` as `2026-12-20T10:15:00+03:00`. */
function readDate(value: string | undefined): string | undefined {
  const match = /^D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(?:Z|([+-]\d\d)'(\d\d)'?)?/.exec(readString(value));
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second, zone, zoneMinutes] = match;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${zone ? `${zone}:${zoneMinutes}` : 'Z'}`;
}

/** The ICC profile of sRGB, the colors of web pages: a matrix and a curve (ISO 15076-1:2005, version 4.2). */
export function srgbProfile(): Buffer {
  const fixed = (...values: number[]) => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, i) => bytes.writeInt32BE(Math.round(value * 65536), i * 4));
    return bytes;
  };
  const element = (type: string, ...data: Buffer[]) => Buffer.concat([Buffer.from(`${type}\0\0\0\0`, 'latin1'), ...data]);
  const words = (value: string) => {
    const characters = Buffer.from(value, 'utf16le').swap16();
    const head = Buffer.alloc(20);
    head.writeUInt32BE(1, 0);
    head.writeUInt32BE(12, 4);
    head.write('enUS', 8, 'latin1');
    head.writeUInt32BE(characters.length, 12);
    head.writeUInt32BE(28, 16);
    return element('mluc', head, characters);
  };
  // f(x) = (a x + b) ^ g from d up, and c x below it.
  const curve = element('para', Buffer.from([0, 3, 0, 0]), fixed(2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045));
  const white = [0.9642, 1, 0.8249] as const;
  const tags: ReadonlyArray<readonly [signature: string, data: Buffer]> = [
    ['desc', words('sRGB')],
    ['cprt', words('No copyright, use freely')],
    ['wtpt', element('XYZ ', fixed(...white))],
    // From the white of sRGB (D65) to the white of ICC profiles (D50), with the Bradford matrix.
    ['chad', element('sf32', fixed(1.04788, 0.02292, -0.05022, 0.02959, 0.99048, -0.01707, -0.00925, 0.01508, 0.75168))],
    ['rXYZ', element('XYZ ', fixed(0.43607, 0.22249, 0.01392))],
    ['gXYZ', element('XYZ ', fixed(0.38515, 0.71687, 0.09708))],
    ['bXYZ', element('XYZ ', fixed(0.14307, 0.06061, 0.7141))],
    ['rTRC', curve],
    ['gTRC', curve],
    ['bTRC', curve],
  ];
  const header = Buffer.alloc(128);
  header.writeUInt32BE(0x04200000, 8);
  header.write('mntrRGB XYZ ', 12, 'latin1');
  [2026, 1, 1].forEach((part, i) => header.writeUInt16BE(part, 24 + i * 2));
  header.write('acsp', 36, 'latin1');
  fixed(...white).copy(header, 68);
  const table = Buffer.alloc(4 + tags.length * 12);
  table.writeUInt32BE(tags.length, 0);
  const offsets = new Map<Buffer, number>();
  const data: Buffer[] = [];
  let offset = header.length + table.length;
  tags.forEach(([signature, value], i) => {
    if (!offsets.has(value)) {
      const padded = Buffer.concat([value, Buffer.alloc(-value.length & 3)]);
      offsets.set(value, offset);
      data.push(padded);
      offset += padded.length;
    }
    table.write(signature, 4 + i * 12, 'latin1');
    table.writeUInt32BE(offsets.get(value)!, 8 + i * 12);
    table.writeUInt32BE(value.length, 12 + i * 12);
  });
  header.writeUInt32BE(offset, 0);
  return Buffer.concat([header, table, ...data]);
}

/** Refuses what PDF/A does not allow and a browser can still print: letters without a font, and pictures with CMYK colors. */
function checkPages(pdf: string, bytes: Buffer, size: number, startOf: (id: number) => number): void {
  const objects = new Map<number, { start: number; dictionary: Dictionary }>();
  for (let id = 1; id < size; id++) {
    const start = startOf(id);
    if (pdf.startsWith('<<', start)) objects.set(id, { start, dictionary: readDictionary(pdf, start) });
  }
  const contents = new Set<number>();
  for (const [id, { dictionary }] of objects) {
    if (dictionary.get('/Subtype') === '/Form') contents.add(id);
    if (dictionary.get('/Type') === '/Page') {
      for (const [, content] of (dictionary.get('/Contents') ?? '').matchAll(/(\d+) 0 R/g)) contents.add(Number(content));
    }
    if (dictionary.get('/ColorSpace')?.includes('/DeviceCMYK')) {
      throw new TypeError('A picture on the page has CMYK colors, for printing presses. Save it with RGB colors.');
    }
  }
  for (const id of contents) {
    const { start, dictionary } = objects.get(id) ?? {};
    if (start === undefined || !dictionary) throw new TypeError(DAMAGED);
    const opening = /stream\r?\n/g;
    opening.lastIndex = start;
    opening.exec(pdf);
    const data = bytes.subarray(opening.lastIndex, opening.lastIndex + Number(dictionary.get('/Length')));
    const content = (dictionary.has('/Filter') ? inflateSync(data) : data).toString('latin1');
    let twoBytes = false;
    // Chrome names each font after its object, and writes the number of each letter in the font: 0 is the empty box.
    for (const [, font, glyphs] of content.matchAll(/\/F(\d+) [\d.]+ Tf\b|<([0-9A-Fa-f]+)> Tj\b/g)) {
      if (font) twoBytes = objects.get(Number(font))?.dictionary.get('/Subtype') === '/Type0';
      else if (twoBytes && glyphs!.match(/.{4}/g)?.includes('0000')) {
        throw new TypeError(
          'The page has a letter that is in no font of the computer that printed it. Install a font with Arabic letters there, such as Noto Sans Arabic.',
        );
      }
    }
  }
}

interface Metadata {
  title: string;
  creator: string;
  producer: string;
  created?: string;
  modified?: string;
}

const xmp = ({ title, creator, producer, created, modified }: Metadata) => `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<pdfaid:part>3</pdfaid:part>
<pdfaid:conformance>B</pdfaid:conformance>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeText(title)}</rdf:li></rdf:Alt></dc:title>
<xmp:CreatorTool>${escapeText(creator)}</xmp:CreatorTool>
${created ? `<xmp:CreateDate>${created}</xmp:CreateDate>\n` : ''}${modified ? `<xmp:ModifyDate>${modified}</xmp:ModifyDate>\n` : ''}<pdf:Producer>${escapeText(producer)}</pdf:Producer>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="r"?>`;

/**
 * Turns a printed invoice into the file that ZATCA wants for the buyer of a standard invoice: a PDF/A-3 with the XML of the
 * invoice inside.
 *
 * `printed` is the PDF that Chrome, Edge, Puppeteer or Playwright makes from a page, such as the one of `invoiceHtml`. The
 * pages stay as they are. `xml` is the invoice as ZATCA returned it after clearance.
 */
export function invoicePdf(printed: Uint8Array, xml: string): Uint8Array {
  const { number } = invoiceKey(xml);
  const bytes = Buffer.from(printed.buffer, printed.byteOffset, printed.byteLength);
  const pdf = bytes.toString('latin1');
  if (!pdf.startsWith('%PDF-1.')) throw new TypeError('This is not a PDF.');
  const end = /\nstartxref\s+(\d+)\s+%%EOF\s*$/.exec(pdf.slice(-1024));
  const xref = Number(end?.[1]);
  const table = /xref\n0 (\d+)\n((?:\d{10} \d{5} [nf][ \r]\n)+)trailer\s*/y;
  table.lastIndex = xref;
  const entries = end && table.exec(pdf);
  if (!entries) throw new TypeError(NOT_FROM_CHROME);
  const trailer = readDictionary(pdf, table.lastIndex);
  const [size, root, info] = ['/Size', '/Root', '/Info'].map((key) => trailer.get(key));
  if (!size || !root || !info || trailer.has('/Prev') || trailer.has('/Encrypt')) throw new TypeError(NOT_FROM_CHROME);

  const startOf = (id: number) => {
    const start = Number(entries[2]!.slice(id * 20, id * 20 + 10));
    const opening = `${id} 0 obj\n`;
    if (!pdf.startsWith(opening, start)) throw new TypeError(DAMAGED);
    return start + opening.length;
  };
  const read = (reference: string) => readDictionary(pdf, startOf(Number(/^(\d+) 0 R$/.exec(reference)?.[1])));
  const properties = read(info);
  const producer = readString(properties.get('/Producer'));
  if (!producer.startsWith('Skia/PDF')) throw new TypeError(NOT_FROM_CHROME);
  const title = readString(properties.get('/Title'));
  // The title of a page of `invoiceHtml` is its heading and the number of the invoice.
  if (Object.values(TITLES).some(([heading]) => title.startsWith(`${heading} `)) && !title.endsWith(` ${number.replace(/\s+/g, ' ')}`)) {
    throw new TypeError(`The PDF is of another invoice ("${title}"), and the XML is of ${number}.`);
  }
  checkPages(pdf, bytes, Number(entries[1]), startOf);

  const first = Number(size);
  const [metadata, profile, file, fileSpec] = [first, first + 1, first + 2, first + 3];
  const stream = (dictionary: string, data: Buffer) =>
    Buffer.concat([Buffer.from(`<<${dictionary} /Length ${data.length}>>\nstream\n`), data, Buffer.from('\nendstream')]);
  const content = Buffer.from(xml, 'utf8');
  const name = `(${invoiceFileName(xml)})`;
  const date = properties.get('/ModDate') ?? properties.get('/CreationDate');
  const icc = srgbProfile();
  const packet = xmp({
    title: title || number,
    creator: readString(properties.get('/Creator')),
    producer,
    created: readDate(properties.get('/CreationDate')),
    modified: readDate(date),
  });

  const catalog = read(root);
  catalog.set('/Metadata', `${metadata} 0 R`);
  catalog.set(
    '/OutputIntents',
    `[<</Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB) /Info (sRGB) /DestOutputProfile ${profile} 0 R>>]`,
  );
  catalog.set('/AF', `[${fileSpec} 0 R]`);
  const names = catalog.get('/Names');
  const allNames: Dictionary = !names ? new Map() : names.startsWith('<<') ? readDictionary(names, 0) : read(names);
  allNames.set('/EmbeddedFiles', `<</Names [${name} ${fileSpec} 0 R]>>`);
  catalog.set('/Names', writeDictionary(allNames));

  const objects: ReadonlyArray<readonly [id: number, body: Buffer]> = [
    [Number.parseInt(root, 10), Buffer.from(writeDictionary(catalog), 'latin1')],
    [metadata, stream('/Type /Metadata /Subtype /XML', Buffer.from(packet, 'utf8'))],
    [profile, stream('/N 3 /Filter /FlateDecode', deflateSync(icc))],
    [
      file,
      stream(
        `/Type /EmbeddedFile /Subtype /text#2Fxml /Params <</Size ${content.length}${date ? ` /ModDate ${date}` : ''}>> /Filter /FlateDecode`,
        deflateSync(content),
      ),
    ],
    [
      fileSpec,
      Buffer.from(`<</Type /Filespec /F ${name} /UF ${name} /Desc (Invoice XML) /AFRelationship /Alternative /EF <</F ${file} 0 R /UF ${file} 0 R>>>>`),
    ],
  ];
  // The new objects go after the end of the file, with a table of their own (ISO 32000-1, 7.5.6).
  const parts: Buffer[] = [bytes];
  let position = bytes.length;
  const add = (part: Buffer) => {
    parts.push(part);
    position += part.length;
  };
  if (!pdf.endsWith('\n')) add(Buffer.from('\n'));
  const offsets = objects.map(([id, body]) => {
    const offset = position;
    add(Buffer.concat([Buffer.from(`${id} 0 obj\n`), body, Buffer.from('\nendobj\n')]));
    return [id, offset] as const;
  });
  const entry = (offset: number) => `${String(offset).padStart(10, '0')} 00000 n \n`;
  const [[rootId, rootOffset], ...added] = offsets as [readonly [number, number], ...Array<readonly [number, number]>];
  const digest = createHash('sha256').update(bytes).update(content).digest('hex').slice(0, 32).toUpperCase();
  add(
    Buffer.from(
      `xref\n${rootId} 1\n${entry(rootOffset)}${first} ${added.length}\n${added.map(([, offset]) => entry(offset)).join('')}` +
        `trailer\n<</Size ${first + added.length} /Root ${root} /Info ${info} /Prev ${xref} /ID [<${digest}> <${digest}>]>>\n` +
        `startxref\n${position}\n%%EOF\n`,
    ),
  );
  return new Uint8Array(Buffer.concat(parts));
}
