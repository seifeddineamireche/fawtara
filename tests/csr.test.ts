import { strict as assert } from 'node:assert';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, it } from 'node:test';
import { createCsr, CsrValidationError, type CsrInput } from '../src/csr.js';
import { generateKeyPair } from '../src/invoice.js';

// --- Minimal DER reader for the assertions. ---

interface Node {
  tag: number;
  /** Whole element, header included. */
  raw: Buffer;
  value: Buffer;
}

function read(buf: Buffer, offset = 0): Node {
  const tag = buf[offset]!;
  let len = buf[offset + 1]!;
  let start = offset + 2;
  if (len & 0x80) {
    const count = len & 0x7f;
    len = 0;
    for (let k = 0; k < count; k++) len = len * 256 + buf[start + k]!;
    start += count;
  }
  return { tag, raw: buf.subarray(offset, start + len), value: buf.subarray(start, start + len) };
}

function children(node: Node): Node[] {
  const out: Node[] = [];
  for (let pos = 0; pos < node.value.length; ) {
    const child = read(node.value, pos);
    out.push(child);
    pos += child.raw.length;
  }
  return out;
}

function oidText(node: Node): string {
  const bytes = [...node.value];
  const parts = [Math.floor(bytes[0]! / 40), bytes[0]! % 40];
  let v = 0;
  for (const b of bytes.slice(1)) {
    v = v * 128 + (b & 0x7f);
    if (!(b & 0x80)) {
      parts.push(v);
      v = 0;
    }
  }
  return parts.join('.');
}

/** Name ::= SEQUENCE OF SET OF { type, value }: returns [oid, tag, text] for each attribute. */
function nameAttributes(name: Node): Array<[string, number, string]> {
  return children(name).map((rdn) => {
    const [type, value] = children(children(rdn)[0]!);
    return [oidText(type!), value!.tag, value!.value.toString('utf8')];
  });
}

const { privateKey } = generateKeyPair();

const input: CsrInput = {
  privateKey,
  environment: 'sandbox',
  commonName: 'POS-001',
  serialNumber: '1-Fawtara|2-0.2.0|3-ed22f1d8-e6a2-1118-9b58-d9a8f11e445f',
  vatNumber: '399999999900003',
  organizationName: 'مؤسسة فوترة التجريبية',
  organizationUnit: 'فرع الرياض',
  address: 'الرياض 1234 طريق الملك فهد',
  industry: 'Retail',
};

function decode(der: Buffer) {
  const [info, algorithm, signature] = children(read(der));
  const [version, subject, spki, attributes] = children(info!);
  const extensionRequest = children(attributes!)[0]!;
  const [requestOid, extensionSet] = children(extensionRequest);
  const extensions = children(children(extensionSet!)[0]!).map((ext) => {
    const [id, value] = children(ext);
    return { id: oidText(id!), value: read(value!.value) };
  });
  return { info: info!, algorithm: algorithm!, signature: signature!, version: version!, subject: subject!, spki: spki!, requestOid: requestOid!, extensions };
}

describe('createCsr', () => {
  it('writes the subject, template and unit details ZATCA expects', () => {
    const csr = createCsr(input);
    const d = decode(csr.der);
    assert.equal(d.version.value[0], 0);
    assert.deepEqual(nameAttributes(d.subject), [
      ['2.5.4.6', 0x13, 'SA'],
      ['2.5.4.11', 0x0c, 'فرع الرياض'],
      ['2.5.4.10', 0x0c, 'مؤسسة فوترة التجريبية'],
      ['2.5.4.3', 0x0c, 'POS-001'],
    ]);
    assert.equal(oidText(d.requestOid), '1.2.840.113549.1.9.14');

    const template = d.extensions.find((e) => e.id === '1.3.6.1.4.1.311.20.2')!;
    assert.equal(template.value.tag, 0x13);
    assert.equal(template.value.value.toString('ascii'), 'TSTZATCA-Code-Signing');

    const san = d.extensions.find((e) => e.id === '2.5.29.17')!;
    const directoryName = children(san.value)[0]!;
    assert.equal(directoryName.tag, 0xa4);
    assert.deepEqual(nameAttributes(children(directoryName)[0]!), [
      ['2.5.4.4', 0x0c, input.serialNumber],
      ['0.9.2342.19200300.100.1.1', 0x0c, '399999999900003'],
      ['2.5.4.12', 0x0c, '1100'],
      ['2.5.4.26', 0x0c, input.address],
      ['2.5.4.15', 0x0c, 'Retail'],
    ]);
  });

  it('is signed with ecdsa-with-SHA256 by the given key', () => {
    const csr = createCsr(input);
    const d = decode(csr.der);
    assert.equal(oidText(children(d.algorithm)[0]!), '1.2.840.10045.4.3.2');
    const publicKey = createPublicKey({ key: d.spki.raw, format: 'der', type: 'spki' });
    assert.deepEqual(publicKey.export({ type: 'spki', format: 'der' }), createPublicKey(privateKey).export({ type: 'spki', format: 'der' }));
    assert.ok(verify('sha256', d.info.raw, publicKey, d.signature.value.subarray(1)));
  });

  it('returns the PEM, and the base64 of the PEM for the API', () => {
    const csr = createCsr(input);
    assert.match(csr.pem, /^-----BEGIN CERTIFICATE REQUEST-----\n[A-Za-z0-9+/=\n]+-----END CERTIFICATE REQUEST-----\n$/);
    assert.equal(Buffer.from(csr.base64, 'base64').toString('utf8'), csr.pem);
    assert.deepEqual(Buffer.from(csr.pem.replace(/-----[^-]+-----|\s+/g, ''), 'base64'), csr.der);
  });

  it('sets the template name and invoice types', () => {
    const template = (environment: CsrInput['environment']) =>
      decode(createCsr({ ...input, environment }).der).extensions[0]!.value.value.toString('ascii');
    assert.equal(template('simulation'), 'PREZATCA-Code-Signing');
    assert.equal(template('production'), 'ZATCA-Code-Signing');

    const title = (invoiceTypes: CsrInput['invoiceTypes']) => {
      const san = decode(createCsr({ ...input, invoiceTypes }).der).extensions[1]!.value;
      return nameAttributes(children(children(san)[0]!)[0]!)[2]![2];
    };
    assert.equal(title('standard'), '1000');
    assert.equal(title('simplified'), '0100');
    assert.equal(title('both'), '1100');
  });

  it('accepts a base64 DER key, as in the ZATCA SDK', () => {
    const { privateKey: key } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
    const base64 = key.export({ type: 'sec1', format: 'der' }).toString('base64');
    assert.ok(createCsr({ ...input, privateKey: base64 }).der.length > 0);
  });

  it('rejects invalid input with every issue', () => {
    const fields = (overrides: Partial<CsrInput>) => {
      try {
        createCsr({ ...input, ...overrides });
      } catch (error) {
        assert.ok(error instanceof CsrValidationError);
        return error.issues.map((i) => i.field);
      }
      return [];
    };
    assert.deepEqual(fields({ vatNumber: '123', serialNumber: 'POS-1' }), ['vatNumber', 'serialNumber']);
    assert.deepEqual(fields({ commonName: ' ' }), ['commonName']);
    assert.deepEqual(fields({ organizationName: 'م'.repeat(33) }), ['organizationName']);
    assert.deepEqual(fields({ countryCode: 'sa' }), ['countryCode']);
    // VAT group: the 11th digit is 1 and the organization unit must be the member's 10-digit TIN.
    assert.deepEqual(fields({ vatNumber: '399999999910003' }), ['organizationUnit']);
    assert.deepEqual(fields({ vatNumber: '399999999910003', organizationUnit: '3999999999' }), []);
  });

  it('warns about tax numbers that look mistyped', () => {
    const warnings = (overrides: Partial<CsrInput>) => createCsr({ ...input, ...overrides }).warnings.map((w) => `${w.code} ${w.field}`);
    assert.deepEqual(warnings({}), []);
    assert.deepEqual(warnings({ vatNumber: '312345678600003' }), []);
    assert.deepEqual(warnings({ vatNumber: '312354678600003' }), ['FAWTARA-VAT-NUMBER vatNumber']);
    // VAT group: the organization unit is the TIN of a member. Otherwise it is any text.
    const group = '312345678610003';
    assert.deepEqual(warnings({ vatNumber: group, organizationUnit: '3123456786' }), []);
    assert.deepEqual(warnings({ vatNumber: group, organizationUnit: '3123546786' }), ['FAWTARA-VAT-NUMBER organizationUnit']);
    assert.deepEqual(warnings({ vatNumber: '312345678600003', organizationUnit: '3123546786' }), []);
  });

  it('rejects keys that are not secp256k1', () => {
    const { privateKey: p256 } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    assert.throws(
      () => createCsr({ ...input, privateKey: p256.export({ type: 'pkcs8', format: 'pem' }) as string }),
      (error: unknown) => error instanceof CsrValidationError && error.issues[0]!.field === 'privateKey',
    );
  });
});
