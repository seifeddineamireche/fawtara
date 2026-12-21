import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeQr, encodeQr } from '../src/qr.js';

describe('QR code', () => {
  it('encodes the Phase 1 example from the ZATCA QR guideline', () => {
    const qr = encodeQr({
      sellerName: 'Bobs Records',
      vatNumber: '310122393500003',
      timestamp: '2022-04-25T15:30:00Z',
      total: '1000.00',
      vatTotal: '150.00',
    });
    assert.equal(qr, 'AQxCb2JzIFJlY29yZHMCDzMxMDEyMjM5MzUwMDAwMwMUMjAyMi0wNC0yNVQxNTozMDowMFoEBzEwMDAuMDAFBjE1MC4wMA==');
  });

  it('round-trips Arabic text and Phase 2 tags', () => {
    const publicKey = Buffer.from([0x30, 0x56, 1, 2, 3]);
    const certificateSignature = Buffer.from([0x30, 0x44, 9, 8, 7]);
    const decoded = decodeQr(
      encodeQr({
        sellerName: 'مؤسسة فوترة',
        vatNumber: '312345678900003',
        timestamp: '2026-12-20T10:15:00Z',
        total: '4181.98',
        vatTotal: '545.48',
        invoiceHash: 'hash==',
        signature: 'sig==',
        publicKey,
        certificateSignature,
      }),
    );
    assert.equal(decoded.sellerName, 'مؤسسة فوترة');
    assert.equal(decoded.total, '4181.98');
    assert.equal(decoded.invoiceHash, 'hash==');
    assert.equal(decoded.signature, 'sig==');
    assert.deepEqual(decoded.publicKey, publicKey);
    assert.deepEqual(decoded.certificateSignature, certificateSignature);
    assert.deepEqual([...decoded.tags.keys()], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('refuses values longer than a TLV record can hold', () => {
    assert.throws(
      () => encodeQr({ sellerName: 'x'.repeat(256), vatNumber: '1', timestamp: 't', total: '1', vatTotal: '0' }),
      RangeError,
    );
  });

  it('detects truncated payloads', () => {
    const truncated = Buffer.from([1, 10, 65, 66]).toString('base64');
    assert.throws(() => decodeQr(truncated), RangeError);
  });
});
