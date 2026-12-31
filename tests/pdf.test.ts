import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';
import { signInvoice } from '../src/invoice.js';
import { invoiceFileName, invoicePdf, srgbProfile } from '../src/pdf.js';
import type { InvoiceInput } from '../src/types.js';
import { makeTestSigner, NOW, simplifiedInvoice, standardInvoice } from './helpers.js';

const signer = makeTestSigner();
const xmlOf = (input: InvoiceInput) => signInvoice(input, signer, { now: NOW }).xml;
const xml = xmlOf(standardInvoice());

const TITLE = 'فاتورة ضريبية STD-0001';
const hex = (text: string) => `<FEFF${Buffer.from(text, 'utf16le').swap16().toString('hex').toUpperCase()}>`;

interface Page {
  info?: string;
  content?: string;
  catalog?: string;
  /** More objects, from number 7. */
  objects?: string[];
  trailer?: string;
}

/** A PDF of one page, put together like those of Chrome. */
function printed({ info, content = 'BT\n/F4 12 Tf\n<00370044> Tj\nET\n', catalog = '', objects = [], trailer = '' }: Page = {}): Buffer {
  const text = deflateSync(Buffer.from(content)).toString('latin1');
  const bodies = [
    info ??
      `<</Title ${hex(TITLE)}\n/Creator (Mozilla/5.0 \\(X11; Linux x86_64\\) Chrome/159.0.0.0)\n/Producer (Skia/PDF m159)\n/CreationDate (D:20261220101600+03'00')\n/ModDate (D:20261220101700+00'00')>>`,
    '<</Type /Page\n/Resources <</Font <</F4 4 0 R\n/F5 5 0 R>>>>\n/MediaBox [0 0 595 842]\n/Contents 3 0 R\n/Parent 6 0 R>>',
    `<</Filter /FlateDecode\n/Length ${text.length}>> stream\n${text}\nendstream`,
    '<</Type /Font\n/Subtype /Type0>>',
    '<</Type /Font\n/Subtype /Type3>>',
    '<</Type /Pages\n/Count 1\n/Kids [2 0 R]>>',
    ...objects,
    `<</Type /Catalog\n/Pages 6 0 R\n/Lang (ar)${catalog}>>`,
  ];
  let pdf = '%PDF-1.4\n%\xd3\xeb\xe9\xe1\n';
  const offsets = bodies.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const size = bodies.length + 1;
  const xref = `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join('')}`;
  return Buffer.from(`${pdf}${xref}trailer\n<</Size ${size}\n/Root ${size - 1} 0 R\n/Info 1 0 R${trailer}>>\nstartxref\n${pdf.length}\n%%EOF\n`, 'latin1');
}

/** Reads a PDF the way a viewer does: from the last table to the first one, where the newest object wins. */
function open(file: Uint8Array) {
  const bytes = Buffer.from(file);
  const pdf = bytes.toString('latin1');
  const offsets = new Map<number, number>();
  const trailers: string[] = [];
  let at: number | undefined = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)![1]);
  while (at !== undefined) {
    assert.ok(pdf.startsWith('xref\n', at));
    const end = pdf.indexOf('trailer\n', at);
    const lines = pdf.slice(at + 5, end).split('\n').slice(0, -1);
    while (lines.length > 0) {
      const [first, count] = lines.shift()!.split(' ').map(Number) as [number, number];
      lines.splice(0, count).forEach((line, i) => {
        assert.match(line, /^\d{10} \d{5} [nf] $/);
        if (line.includes('n') && !offsets.has(first + i)) offsets.set(first + i, Number(line.slice(0, 10)));
      });
    }
    trailers.push(pdf.slice(end + 8, pdf.indexOf('startxref', end)));
    const previous: string | undefined = /\/Prev (\d+)/.exec(trailers.at(-1)!)?.[1];
    at = previous === undefined ? undefined : Number(previous);
  }
  const object = (reference: string | undefined) => {
    const id = Number(/^(\d+) 0 R$/.exec(reference!)![1]);
    const start = offsets.get(id)!;
    assert.ok(pdf.startsWith(`${id} 0 obj\n`, start), `object ${id}`);
    const dictionary = pdf.slice(start, pdf.indexOf('endobj', start)).split('stream\n')[0]!;
    const from = pdf.indexOf('stream\n', start) + 7;
    const length = Number(/\/Length (\d+)/.exec(dictionary)?.[1]);
    return {
      dictionary,
      data: () => {
        assert.ok(pdf.startsWith('\nendstream\nendobj\n', from + length));
        const data = bytes.subarray(from, from + length);
        return dictionary.includes('/FlateDecode') ? inflateSync(data) : data;
      },
    };
  };
  const reference = (text: string, key: string) => new RegExp(`${key} \\[?(\\d+ 0 R)`).exec(text)?.[1];
  const catalog = object(reference(trailers[0]!, '/Root')).dictionary;
  return { trailers, object, reference, catalog };
}

describe('invoicePdf', () => {
  const source = printed();
  const file = invoicePdf(source, xml);
  const { trailers, object, reference, catalog } = open(file);

  it('adds to the end, and changes nothing of what was printed', () => {
    assert.ok(Buffer.from(file).subarray(0, source.length).equals(source));
    assert.match(catalog, /\/Type \/Catalog\n\/Pages 6 0 R\n\/Lang \(ar\)\n/);
    assert.equal(trailers.length, 2);
    assert.match(trailers[0]!, /\/Size 12 \/Root 7 0 R \/Info 1 0 R/);
    assert.match(trailers[0]!, /\/ID \[<([0-9A-F]{32})> <\1>\]/);
  });

  it('has the XML inside, as an alternative of the pages', () => {
    const spec = reference(catalog, '/AF')!;
    const name = '312345678600003_20261220T101500_STD-0001.xml';
    assert.ok(catalog.includes(`/Names <</EmbeddedFiles <</Names [(${name}) ${spec}]>>>>`));
    const { dictionary } = object(spec);
    assert.ok(dictionary.includes(`/F (${name}) /UF (${name})`) && dictionary.includes('/AFRelationship /Alternative'));
    const attached = object(reference(dictionary, '/EF <</F'));
    assert.equal(attached.data().toString('utf8'), xml);
    assert.ok(attached.dictionary.includes('/Subtype /text#2Fxml'));
    assert.ok(attached.dictionary.includes(`/Params <</Size ${Buffer.byteLength(xml)} /ModDate (D:20261220101700+00'00')>>`));
  });

  it('says that it is a PDF/A-3, with the same title and dates as before', () => {
    const { dictionary, data } = object(reference(catalog, '/Metadata'));
    assert.ok(!dictionary.includes('/Filter'));
    const metadata = data().toString('utf8');
    assert.match(metadata, /^<\?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"\?>\n/);
    for (const element of [
      '<pdfaid:part>3</pdfaid:part>',
      '<pdfaid:conformance>B</pdfaid:conformance>',
      `<rdf:li xml:lang="x-default">${TITLE}</rdf:li>`,
      '<xmp:CreatorTool>Mozilla/5.0 (X11; Linux x86_64) Chrome/159.0.0.0</xmp:CreatorTool>',
      '<xmp:CreateDate>2026-12-20T10:16:00+03:00</xmp:CreateDate>',
      '<xmp:ModifyDate>2026-12-20T10:17:00+00:00</xmp:ModifyDate>',
      '<pdf:Producer>Skia/PDF m159</pdf:Producer>',
    ]) {
      assert.ok(metadata.includes(element), element);
    }
  });

  it('has the color profile of sRGB', () => {
    assert.ok(catalog.includes('/S /GTS_PDFA1 /OutputConditionIdentifier (sRGB)'));
    assert.ok(object(reference(catalog, '/DestOutputProfile')).data().equals(srgbProfile()));
  });

  it('gives each new object its type', () => {
    const spec = object(reference(catalog, '/AF')).dictionary;
    for (const [dictionary, type] of [
      [object(reference(catalog, '/Metadata')).dictionary, '<</Type /Metadata /Subtype /XML /Length '],
      [object(reference(catalog, '/DestOutputProfile')).dictionary, '<</N 3 /Filter /FlateDecode /Length '],
      [object(reference(spec, '/EF <</F')).dictionary, '<</Type /EmbeddedFile /Subtype '],
      [spec, '<</Type /Filespec /F '],
    ] as const) {
      assert.ok(dictionary.includes(` obj\n${type}`), dictionary);
    }
    assert.equal(reference(spec, '/EF <</F'), /\/EF <<\/F \d+ 0 R \/UF (\d+ 0 R)>>/.exec(spec)![1]);
    assert.match(catalog, /\/OutputIntents \[<<\/Type \/OutputIntent \/S \/GTS_PDFA1 [^[]*>>\]/);
  });

  it('works with objects that are not dictionaries, and without a line break at the end', () => {
    const page = printed({ objects: ['[1 (a) <</B [2 0 R]>>]', '42'] });
    assert.match(open(invoicePdf(page, xml)).catalog, /\/AF /);
    const file = Buffer.from(invoicePdf(page.subarray(0, -1), xml));
    assert.match(open(file).catalog, /\/AF /);
    assert.ok(file.toString('latin1').includes('%%EOF\n9 0 obj\n'));
  });

  it('makes the same file again', () => {
    assert.deepEqual(invoicePdf(source, xml), file);
    // A Uint8Array that is a part of a larger one, like many of Node.js.
    const larger = new Uint8Array(source.length + 20);
    larger.set(source, 10);
    assert.deepEqual(invoicePdf(larger.subarray(10, 10 + source.length), xml), file);
  });

  it('keeps the names that the PDF already has', () => {
    for (const [names, objects] of [['<</Dests 2 0 R>>', []], ['7 0 R', ['<</Dests 2 0 R>>']]] as const) {
      const page = printed({ catalog: `\n/Names ${names}`, objects: [...objects] });
      assert.match(open(invoicePdf(page, xml)).catalog, /\/Names <<\/Dests 2 0 R\n\/EmbeddedFiles <</);
    }
  });

  it('reads every kind of PDF text in the title', () => {
    const titleOf = (value: string) => {
      const page = open(invoicePdf(printed({ info: `<</Title ${value}\n/Producer (Skia/PDF m159)>>` }), xml));
      return /x-default">([^]*?)<\/rdf:li>/.exec(page.object(page.reference(page.catalog, '/Metadata')).data().toString('utf8'))![1];
    };
    assert.equal(titleOf('(A \\(b\\) (c) \\\\ \\101\\t<&>)'), 'A (b) (c) \\ A\t&lt;&amp;&gt;');
    assert.equal(titleOf('(1\\) \\( >> \\\\)'), '1) ( &gt;&gt; \\');
    assert.equal(titleOf(hex('فاتورة 😀 >>')), 'فاتورة 😀 &gt;&gt;');
    assert.equal(titleOf('()'), 'STD-0001');
  });

  it('refuses the page of another invoice', () => {
    const other = xmlOf(standardInvoice({ number: 'STD-0002' }));
    assert.throws(() => invoicePdf(source, other), /PDF is of another invoice \("فاتورة ضريبية STD-0001"\), and the XML is of STD-0002/);
    // The title of a page of your own may be anything.
    invoicePdf(printed({ info: '<</Title (My shop)\n/Producer (Skia/PDF m159)>>' }), other);
  });

  it('refuses letters without a font', () => {
    const page = (content: string) => () => invoicePdf(printed({ content }), xml);
    assert.throws(page('/F4 12 Tf\n<003700000044> Tj\n'), /in no font of the computer/);
    assert.throws(page('/F5 12 Tf\n<41> Tj\n/F4 9.5 Tf\n1 0 0 1 0 0 Tm\n<0000> Tj\n'), /in no font of the computer/);
    page('/F4 12 Tf\n<370000440100> Tj\n')(); // 3700, 0044 and 0100
    page('/F4 12 Tf\n<0037> Tj\n/F5 12 Tf\n<0000> Tj\n')(); // Fonts of type 3 have letters of one byte.
    const form = '<</Type /XObject\n/Subtype /Form\n/Length 23>> stream\n/F4 12 Tf\n<00000044> Tj\nendstream';
    assert.throws(() => invoicePdf(printed({ objects: [form] }), xml), /in no font of the computer/);
  });

  it('refuses pictures with CMYK colors', () => {
    const picture = (colors: string) => printed({ objects: [`<</Type /XObject\n/Subtype /Image\n/ColorSpace ${colors}\n/Length 1>> stream\n0\nendstream`] });
    assert.throws(() => invoicePdf(picture('/DeviceCMYK'), xml), /CMYK/);
    invoicePdf(picture('/DeviceRGB'), xml);
  });

  it('refuses what is not a PDF of Chrome', () => {
    const refused = (pdf: Uint8Array, message: RegExp) => assert.throws(() => invoicePdf(pdf, xml), message);
    refused(Buffer.from('<!DOCTYPE html>'), /not a PDF/);
    refused(printed({ info: '<</Producer (LibreOffice 26.8)>>' }), /Only a PDF that Chrome/);
    refused(printed({ trailer: '\n/Encrypt 5 0 R' }), /Only a PDF that Chrome/);
    refused(file, /Only a PDF that Chrome/); // It is a PDF/A-3 already.
    refused(source.subarray(0, -40), /Only a PDF that Chrome/);
    refused(Buffer.from(source.toString('latin1').replace('4 0 obj', '4 1 obj'), 'latin1'), /damaged/);
    assert.throws(() => invoicePdf(source, '<Order/>'), /not the XML of an invoice/);
  });
});

describe('invoiceFileName', () => {
  it("follows chapter 14 of ZATCA's XML implementation standard", () => {
    assert.equal(invoiceFileName(xml), '312345678600003_20261220T101500_STD-0001.xml');
    assert.equal(invoiceFileName(xml, 'pdf'), '312345678600003_20261220T101500_STD-0001.pdf');
    assert.equal(invoiceFileName(xmlOf(simplifiedInvoice({ number: 'A/7 & <b>_ف' }))), '312345678600003_20261220T101500_A-7----b---.xml');
  });

  it('reads the number of the invoice, and not the ID of the signature or of the buyer', () => {
    assert.ok(xml.indexOf('<cbc:ID>') < xml.indexOf('</ext:UBLExtensions>'));
    const time = xml.replace(/(<cbc:IssueTime>[^<]*)/, '$1Z');
    assert.equal(invoiceFileName(time), '312345678600003_20261220T101500_STD-0001.xml');
    assert.throws(() => invoiceFileName(xml.replace(/<cac:AccountingSupplierParty>[^]*<\/cac:AccountingSupplierParty>/, '')), TypeError);
  });
});

describe('srgbProfile', () => {
  const profile = srgbProfile();
  const tags = new Map(
    Array.from({ length: profile.readUInt32BE(128) }, (_, i) => {
      const [offset, size] = [profile.readUInt32BE(136 + i * 12), profile.readUInt32BE(140 + i * 12)];
      return [profile.toString('latin1', 132 + i * 12, 136 + i * 12), profile.subarray(offset, offset + size)];
    }),
  );
  const numbers = (tag: string, start = 8) =>
    Array.from({ length: (tags.get(tag)!.length - start) / 4 }, (_, i) => tags.get(tag)!.readInt32BE(start + i * 4) / 65536);

  it('has the header and the tags of ISO 15076-1 for a display', () => {
    assert.equal(profile.readUInt32BE(0), profile.length);
    assert.equal(profile.toString('latin1', 12, 24), 'mntrRGB XYZ ');
    assert.equal(profile.toString('latin1', 36, 40), 'acsp');
    assert.equal(profile.readUInt32BE(8), 0x04200000); // version 4.2
    assert.deepEqual([68, 72, 76].map((at) => profile.readInt32BE(at) / 65536), numbers('wtpt'));
    assert.deepEqual([...tags.keys()], ['desc', 'cprt', 'wtpt', 'chad', 'rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC']);
    const description = tags.get('desc')!;
    // One text: 12 bytes for each entry of its table, the language, the length and where it starts.
    assert.deepEqual([8, 12, 20, 24].map((at) => description.readUInt32BE(at)), [1, 12, 8, 28]);
    assert.equal(description.toString('latin1', 0, 4) + description.toString('latin1', 16, 20), 'mlucenUS');
    assert.equal(new TextDecoder('utf-16be').decode(description.subarray(28)), 'sRGB');
  });

  it('gives white and grays the right values', () => {
    const [red, green, blue, white] = ['rXYZ', 'gXYZ', 'bXYZ', 'wtpt'].map((tag) => numbers(tag));
    white!.forEach((value, i) => assert.ok(Math.abs(red![i]! + green![i]! + blue![i]! - value) < 0.0005));
    const [g, a, b, c, d] = numbers('rTRC', 12) as [number, number, number, number, number];
    const curve = (x: number) => (x >= d ? (a * x + b) ** g : c * x);
    for (const [encoded, linear] of [[0, 0], [10 / 255, 0.003035], [0.5, 0.214041], [1, 1]] as const) {
      assert.ok(Math.abs(curve(encoded) - linear) < 0.0001, `${encoded}`);
    }
  });
});
