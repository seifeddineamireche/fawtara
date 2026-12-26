import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { buildInvoice, generateKeyPair, signInvoice } from '../src/invoice.js';
import { parseCertificate } from '../src/certificate.js';
import { decodeQr } from '../src/qr.js';
import { GENESIS_PIH } from '../src/codes.js';
import type { InvoiceInput } from '../src/types.js';
import { InvoiceValidationError } from '../src/validate.js';
import { hashInputFromXml, makeTestSigner, NOW, pick, simplifiedInvoice, standardInvoice, TEST_SERIAL } from './helpers.js';

const signer = makeTestSigner();
const signingTime = new Date('2026-12-20T10:16:00Z');
const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest();

describe('buildInvoice', () => {
  it('builds UBL 2.1 XML with the ZATCA header fields', () => {
    const built = buildInvoice(standardInvoice(), { now: NOW });
    assert.ok(built.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"'));
    assert.match(built.xml, /<cbc:ProfileID>reporting:1\.0<\/cbc:ProfileID>/);
    assert.match(built.xml, /<cbc:InvoiceTypeCode name="0100000">388<\/cbc:InvoiceTypeCode>/);
    assert.match(built.xml, /<cbc:ID>ICV<\/cbc:ID>\s*<cbc:UUID>1<\/cbc:UUID>/);
    assert.match(built.xml, new RegExp(`<cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${GENESIS_PIH}</cbc:EmbeddedDocumentBinaryObject>`));
    assert.match(built.xml, /<cbc:PlotIdentification>8228<\/cbc:PlotIdentification>/);
    assert.match(built.xml, /<cbc:ActualDeliveryDate>2026-12-20<\/cbc:ActualDeliveryDate>/);
    assert.match(built.xml, /<cbc:PaymentMeansCode>42<\/cbc:PaymentMeansCode>/);
    assert.doesNotMatch(built.xml, /UBLExtensions|cac:Signature|<cbc:ID>QR/);
    // One tax total without subtotals and one with them (BR-KSA-EN16931-08/09).
    assert.equal(built.xml.match(/<cac:TaxTotal>/g)!.length, 2 + 2);
  });

  it('writes the special transaction types in the transaction code', () => {
    const name = (input: InvoiceInput) => pick(buildInvoice(input, { now: NOW }).xml, /<cbc:InvoiceTypeCode name="(\d+)">/);
    assert.equal(name(standardInvoice({ transaction: { thirdParty: true } })), '0110000');
    assert.equal(name(simplifiedInvoice({ transaction: { nominal: true } })), '0201000');
    assert.equal(name(standardInvoice({ transaction: { summary: true, export: false } })), '0100010');
    assert.equal(name(standardInvoice({ transaction: { selfBilled: true, thirdParty: true } })), '0110001');
    const buyer = { ...standardInvoice().buyer!, vatNumber: undefined, id: { scheme: 'OTH' as const, value: 'US1234' } };
    assert.equal(name(standardInvoice({ transaction: { export: true }, buyer })), '0100100');
  });

  it('returns the hash of its own canonical XML', () => {
    const built = buildInvoice(simplifiedInvoice(), { now: NOW });
    assert.equal(built.invoiceHash, sha256(hashInputFromXml(built.xml)).toString('base64'));
  });

  it('writes credit note references', () => {
    const built = buildInvoice(
      simplifiedInvoice({ type: 'credit-note', billingReference: 'SME-0001', noteReason: 'إرجاع', paymentMeansCode: '10' }),
      { now: NOW },
    );
    assert.match(built.xml, /<cbc:InvoiceTypeCode name="0200000">381<\/cbc:InvoiceTypeCode>/);
    assert.match(built.xml, /<cac:InvoiceDocumentReference>\s*<cbc:ID>SME-0001<\/cbc:ID>/);
    assert.match(built.xml, /<cbc:InstructionNote>إرجاع<\/cbc:InstructionNote>/);
  });

  it('escapes text', () => {
    const built = buildInvoice(simplifiedInvoice({ lines: [{ name: 'A & B <C>', quantity: 1, unitPrice: 1 }] }), { now: NOW });
    assert.match(built.xml, /<cbc:Name>A &amp; B &lt;C&gt;<\/cbc:Name>/);
  });

  it('throws on invalid input', () => {
    assert.throws(() => buildInvoice(simplifiedInvoice({ lines: [] }), { now: NOW }), InvoiceValidationError);
  });
});

describe('signInvoice', () => {
  const signed = signInvoice(simplifiedInvoice(), signer, { now: NOW, signingTime });

  it('hashes the invoice the way the ZATCA SDK does', () => {
    assert.equal(signed.invoiceHash, sha256(hashInputFromXml(signed.xml)).toString('base64'));
    assert.equal(pick(signed.xml, /<ds:Reference Id="invoiceSignedData" URI="">[\s\S]*?<ds:DigestValue>([^<]+)</), signed.invoiceHash);
  });

  it('signs the invoice hash with ECDSA secp256k1', () => {
    const key = createPublicKey({ key: signer.publicKeyDer, format: 'der', type: 'spki' });
    const sig = Buffer.from(signed.signature, 'base64');
    assert.ok(verify('sha256', Buffer.from(signed.invoiceHash, 'base64'), key, sig));
    assert.equal(pick(signed.xml, /<ds:SignatureValue>([^<]+)</), signed.signature);
  });

  it('writes the XAdES signed properties and their digest', () => {
    assert.match(signed.xml, /<xades:SigningTime>2026-12-20T10:16:00Z<\/xades:SigningTime>/);
    assert.match(signed.xml, /<ds:X509IssuerName>CN=Fawtara Test CA, DC=gov, DC=local<\/ds:X509IssuerName>/);
    assert.match(signed.xml, new RegExp(`<ds:X509SerialNumber>${TEST_SERIAL.toString(10)}</ds:X509SerialNumber>`));
    const certB64 = signer.certificateDer.toString('base64');
    const certDigest = Buffer.from(sha256(certB64).toString('hex')).toString('base64');
    assert.equal(pick(signed.xml, /<xades:CertDigest>[\s\S]*?<ds:DigestValue>([^<]+)</), certDigest);
    assert.equal(pick(signed.xml, /<ds:X509Certificate>([^<]+)</), certB64);

    const start = signed.xml.indexOf('<xades:SignedProperties');
    const end = signed.xml.indexOf('</xades:SignedProperties>') + '</xades:SignedProperties>'.length;
    const forDigest = signed.xml
      .slice(start, end)
      .replace('<xades:SignedProperties ', '<xades:SignedProperties xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" ')
      .replace(/<ds:(\w+)/g, '<ds:$1 xmlns:ds="http://www.w3.org/2000/09/xmldsig#"');
    const expected = Buffer.from(sha256(forDigest).toString('hex')).toString('base64');
    assert.equal(pick(signed.xml, /URI="#xadesSignedProperties">[\s\S]*?<ds:DigestValue>([^<]+)</), expected);
  });

  it('places the signature parts where UBL expects them', () => {
    const order = ['<ext:UBLExtensions>', '<cbc:ProfileID>', '<cbc:ID>PIH</cbc:ID>', '<cbc:ID>QR</cbc:ID>', '<cac:Signature>', '<cac:AccountingSupplierParty>'];
    const positions = order.map((tag) => signed.xml.indexOf(tag));
    assert.ok(positions.every((p) => p > 0));
    assert.deepEqual([...positions].sort((a, b) => a - b), positions);
    assert.match(signed.xml, /<cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades<\/cbc:SignatureMethod>/);
  });

  it('puts the Phase 2 fields in the QR code', () => {
    assert.equal(pick(signed.xml, /<cbc:ID>QR<\/cbc:ID>[\s\S]*?mimeCode="text\/plain">([^<]+)</), signed.qr);
    const qr = decodeQr(signed.qr);
    assert.equal(qr.sellerName, 'مؤسسة فوترة التجريبية');
    assert.equal(qr.vatNumber, '312345678900003');
    assert.equal(qr.timestamp, '2026-12-20T10:15:00');
    assert.equal(qr.total, '4181.98');
    assert.equal(qr.vatTotal, '545.48');
    assert.equal(qr.invoiceHash, signed.invoiceHash);
    assert.equal(qr.signature, signed.signature);
    assert.deepEqual(qr.publicKey, signer.publicKeyDer);
    assert.deepEqual(qr.certificateSignature, signer.certificateSignature);
  });

  it('gives the same hash for the same invoice', () => {
    const again = signInvoice(simplifiedInvoice(), signer, { now: NOW, signingTime: new Date() });
    assert.equal(again.invoiceHash, signed.invoiceHash);
  });

  it('chains invoices through the previous invoice hash', () => {
    const next = signInvoice(simplifiedInvoice({ number: 'SME-0002', icv: 2, pih: signed.invoiceHash, uuid: undefined }), signer, { now: NOW });
    assert.match(next.xml, new RegExp(`<cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${signed.invoiceHash.replace(/[+/]/g, '\\$&')}<`));
    assert.notEqual(next.invoiceHash, signed.invoiceHash);
  });

  it('accepts certificates as base64 DER or as the ZATCA binarySecurityToken, and keys as base64 DER', () => {
    const certB64 = signer.certificateDer.toString('base64');
    const token = Buffer.from(certB64).toString('base64');
    const keyB64 = signer.privateKey.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    for (const certificate of [certB64, token]) {
      const out = signInvoice(simplifiedInvoice(), { certificate, privateKey: keyB64 }, { now: NOW, signingTime });
      assert.equal(out.invoiceHash, signed.invoiceHash);
    }
    assert.equal(parseCertificate(token).base64, certB64);
  });

  it('signs standard invoices too', () => {
    const std = signInvoice(standardInvoice(), signer, { now: NOW });
    assert.match(std.xml, /<cbc:InvoiceTypeCode name="0100000">388<\/cbc:InvoiceTypeCode>/);
    assert.equal(std.invoiceHash, sha256(hashInputFromXml(std.xml)).toString('base64'));
  });
});

describe('generateKeyPair', () => {
  it('creates secp256k1 keys', () => {
    const { privateKey, publicKey } = generateKeyPair();
    assert.match(privateKey, /BEGIN EC PRIVATE KEY/);
    assert.equal(createPublicKey(publicKey).asymmetricKeyDetails?.namedCurve, 'secp256k1');
  });
});
