/** ZATCA QR code payload: a base64 string of tag-length-value (TLV) records. */

export interface QrFields {
  /** Tag 1: seller name. */
  sellerName: string;
  /** Tag 2: seller VAT registration number. */
  vatNumber: string;
  /** Tag 3: invoice date and time, for example "2026-12-20T10:00:00Z". */
  timestamp: string;
  /** Tag 4: invoice total including VAT, for example "1150.00". After a prepayment, it is the amount that is left to pay. */
  total: string;
  /** Tag 5: VAT total, for example "150.00". On an invoice in another currency it is in that currency, like tag 4. */
  vatTotal: string;
  /** Tag 6 (Phase 2): invoice hash, base64. */
  invoiceHash?: string;
  /** Tag 7 (Phase 2): ECDSA signature of the invoice hash, base64. */
  signature?: string;
  /** Tag 8 (Phase 2): ECDSA public key of the signing certificate (DER SubjectPublicKeyInfo). */
  publicKey?: Uint8Array;
  /** Tag 9 (Phase 2, simplified invoices): ZATCA CA signature of the certificate (DER). */
  certificateSignature?: Uint8Array;
}

function tlv(tag: number, value: Uint8Array): Buffer {
  if (value.length > 255) {
    throw new RangeError(`QR tag ${tag} is ${value.length} bytes; a TLV value can hold at most 255 bytes.`);
  }
  return Buffer.concat([Buffer.from([tag, value.length]), value]);
}

/** Encodes QR fields to the base64 TLV payload. Phase 1 needs tags 1 to 5; Phase 2 adds tags 6 to 9. */
export function encodeQr(fields: QrFields): string {
  const utf8 = (s: string) => Buffer.from(s, 'utf8');
  const parts = [
    tlv(1, utf8(fields.sellerName)),
    tlv(2, utf8(fields.vatNumber)),
    tlv(3, utf8(fields.timestamp)),
    tlv(4, utf8(fields.total)),
    tlv(5, utf8(fields.vatTotal)),
  ];
  if (fields.invoiceHash !== undefined) parts.push(tlv(6, utf8(fields.invoiceHash)));
  if (fields.signature !== undefined) parts.push(tlv(7, utf8(fields.signature)));
  if (fields.publicKey !== undefined) parts.push(tlv(8, fields.publicKey));
  if (fields.certificateSignature !== undefined) parts.push(tlv(9, fields.certificateSignature));
  return Buffer.concat(parts).toString('base64');
}

export interface DecodedQr {
  /** Raw value of every tag found, keyed by tag number. */
  tags: Map<number, Buffer>;
  sellerName?: string;
  vatNumber?: string;
  timestamp?: string;
  total?: string;
  vatTotal?: string;
  invoiceHash?: string;
  signature?: string;
  publicKey?: Buffer;
  certificateSignature?: Buffer;
}

/** Decodes a base64 TLV QR payload. Throws when the payload is truncated. */
export function decodeQr(payload: string): DecodedQr {
  const bytes = Buffer.from(payload.trim(), 'base64');
  const tags = new Map<number, Buffer>();
  let i = 0;
  while (i < bytes.length) {
    if (i + 2 > bytes.length) throw new RangeError('QR payload is truncated.');
    const tag = bytes[i] as number;
    const length = bytes[i + 1] as number;
    const end = i + 2 + length;
    if (end > bytes.length) throw new RangeError(`QR tag ${tag} is truncated.`);
    tags.set(tag, bytes.subarray(i + 2, end));
    i = end;
  }
  const str = (t: number) => tags.get(t)?.toString('utf8');
  return {
    tags,
    sellerName: str(1),
    vatNumber: str(2),
    timestamp: str(3),
    total: str(4),
    vatTotal: str(5),
    invoiceHash: str(6),
    signature: str(7),
    publicKey: tags.get(8),
    certificateSignature: tags.get(9),
  };
}
