import { createHash, generateKeyPairSync, randomUUID, sign as ecdsaSign } from 'node:crypto';
import { loadPrivateKey, parseCertificate, type CertificateInfo } from './certificate.js';
import { encodeQr } from './qr.js';
import type { BuildOptions, BuiltInvoice, InvoiceInput, SignedInvoice, Signer, SignOptions, ValidationIssue } from './types.js';
import { buildInvoiceTree, type SignatureSlots } from './ubl.js';
import { analyzeInvoice, InvoiceValidationError, totalsFromAnalysis, type Analysis } from './validate.js';
import { el, serialize, text, type XmlElement, type XmlNode, type XmlRaw } from './xml.js';

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';
const DS = 'http://www.w3.org/2000/09/xmldsig#';
const XADES = 'http://uri.etsi.org/01903/v1.3.2#';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
const C14N11 = 'http://www.w3.org/2006/12/xml-c14n11';
const XPATH = 'http://www.w3.org/TR/1999/REC-xpath-19991116';
/** Depth of xades:SignedProperties below the Invoice root, which fixes its indentation. */
const SIGNED_PROPERTIES_DEPTH = 9;

function analyzeOrThrow(input: InvoiceInput, options: BuildOptions): Analysis {
  const analysis = analyzeInvoice(input, options);
  if (analysis.issues.length > 0) throw new InvoiceValidationError(analysis.issues);
  return analysis;
}

/** SHA-256 of the canonical invoice without UBLExtensions, cac:Signature and the QR reference. */
function invoiceHashBytes(root: XmlElement, excluded: Set<XmlNode>): Buffer {
  const canonical = serialize(root, 0, { skip: (n) => excluded.has(n) });
  return createHash('sha256').update(canonical, 'utf8').digest();
}

/** Builds the UBL 2.1 XML of an invoice without a signature. Throws InvoiceValidationError when the invoice is not valid. */
export function buildInvoice(input: InvoiceInput, options: BuildOptions = {}): BuiltInvoice {
  const analysis = analyzeOrThrow(input, options);
  const uuid = input.uuid ?? randomUUID();
  const root = buildInvoiceTree(input, analysis, uuid);
  return {
    xml: `${XML_DECLARATION}${serialize(root)}\n`,
    invoiceHash: invoiceHashBytes(root, new Set()).toString('base64'),
    uuid,
    totals: totalsFromAnalysis(analysis),
    warnings: analysis.warnings,
  };
}

function formatSigningTime(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function signedProperties(cert: CertificateInfo, signingTime: string): XmlElement {
  return el(
    'xades:SignedProperties',
    { Id: 'xadesSignedProperties' },
    el(
      'xades:SignedSignatureProperties',
      null,
      text('xades:SigningTime', signingTime),
      el(
        'xades:SigningCertificate',
        null,
        el(
          'xades:Cert',
          null,
          el('xades:CertDigest', null, el('ds:DigestMethod', { Algorithm: SHA256 }), text('ds:DigestValue', cert.digest)),
          el(
            'xades:IssuerSerial',
            null,
            text('ds:X509IssuerName', cert.issuerName),
            text('ds:X509SerialNumber', cert.serialNumber),
          ),
        ),
      ),
    ),
  );
}

/**
 * Digest of the signed properties, computed the way the official ZATCA SDK does it: the element as
 * it appears in the document, with the xades and ds namespaces declared on the elements that use
 * them, hashed with SHA-256, hex encoded, then base64 encoded.
 */
function signedPropertiesDigest(rendered: string): string {
  const withNamespaces = rendered
    .replace('<xades:SignedProperties ', `<xades:SignedProperties xmlns:xades="${XADES}" `)
    .replace(/<ds:(\w+)/g, `<ds:$1 xmlns:ds="${DS}"`);
  const hex = createHash('sha256').update(withNamespaces, 'utf8').digest('hex');
  return Buffer.from(hex, 'utf8').toString('base64');
}

function extensionsBlock(invoiceHash: string, signature: string, cert: CertificateInfo, props: XmlElement, propsDigest: string): XmlElement {
  const transform = (xpath: string) => el('ds:Transform', { Algorithm: XPATH }, text('ds:XPath', xpath));
  return el(
    'ext:UBLExtensions',
    null,
    el(
      'ext:UBLExtension',
      null,
      text('ext:ExtensionURI', 'urn:oasis:names:specification:ubl:dsig:enveloped:xades'),
      el(
        'ext:ExtensionContent',
        null,
        el(
          'sig:UBLDocumentSignatures',
          {
            'xmlns:sig': 'urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2',
            'xmlns:sac': 'urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2',
            'xmlns:sbc': 'urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2',
          },
          el(
            'sac:SignatureInformation',
            null,
            text('cbc:ID', 'urn:oasis:names:specification:ubl:signature:1'),
            text('sbc:ReferencedSignatureID', 'urn:oasis:names:specification:ubl:signature:Invoice'),
            el(
              'ds:Signature',
              { 'xmlns:ds': DS, Id: 'signature' },
              el(
                'ds:SignedInfo',
                null,
                el('ds:CanonicalizationMethod', { Algorithm: C14N11 }),
                el('ds:SignatureMethod', { Algorithm: 'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256' }),
                el(
                  'ds:Reference',
                  { Id: 'invoiceSignedData', URI: '' },
                  el(
                    'ds:Transforms',
                    null,
                    transform('not(//ancestor-or-self::ext:UBLExtensions)'),
                    transform('not(//ancestor-or-self::cac:Signature)'),
                    transform("not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])"),
                    el('ds:Transform', { Algorithm: C14N11 }),
                  ),
                  el('ds:DigestMethod', { Algorithm: SHA256 }),
                  text('ds:DigestValue', invoiceHash),
                ),
                el(
                  'ds:Reference',
                  { Type: 'http://www.w3.org/2000/09/xmldsig#SignatureProperties', URI: '#xadesSignedProperties' },
                  el('ds:DigestMethod', { Algorithm: SHA256 }),
                  text('ds:DigestValue', propsDigest),
                ),
              ),
              text('ds:SignatureValue', signature),
              el('ds:KeyInfo', null, el('ds:X509Data', null, text('ds:X509Certificate', cert.base64))),
              el('ds:Object', null, el('xades:QualifyingProperties', { 'xmlns:xades': XADES, Target: 'signature' }, props)),
            ),
          ),
        ),
      ),
    ),
  );
}

/**
 * Compares the VAT number in the certificate with the one of the taxpayer who issues the invoice. ZATCA refuses invoices of
 * another one: "User only allowed to use the vat number that exists in the authentication certificate". Buyers issue and
 * submit self-billed invoices themselves (E-invoicing Detailed Technical Guidelines), so there it may be the buyer's.
 */
function certificateWarnings(input: InvoiceInput, cert: CertificateInfo): ValidationIssue[] {
  const issuers = [input.seller.vatNumber, input.transaction?.selfBilled ? input.buyer?.vatNumber : undefined];
  if (cert.vatNumber === undefined || issuers.includes(cert.vatNumber)) return [];
  const message = `The certificate is for the VAT number ${cert.vatNumber}. ZATCA refuses invoices of another VAT number.`;
  return [{ code: 'FAWTARA-CERTIFICATE-VAT', field: 'seller.vatNumber', message }];
}

/**
 * Builds, hashes and signs an invoice (ZATCA Phase 2), and adds the QR code.
 * Throws InvoiceValidationError when the invoice is not valid.
 */
export function signInvoice(input: InvoiceInput, signer: Signer, options: SignOptions = {}): SignedInvoice {
  const analysis = analyzeOrThrow(input, options);
  const cert = parseCertificate(signer.certificate);
  const privateKey = loadPrivateKey(signer.privateKey);
  const uuid = input.uuid ?? randomUUID();

  const extensions: XmlRaw = { raw: '' };
  const qrValue = text('cbc:EmbeddedDocumentBinaryObject', '', { mimeCode: 'text/plain' });
  const slots: SignatureSlots = {
    extensions,
    qr: el('cac:AdditionalDocumentReference', null, text('cbc:ID', 'QR'), el('cac:Attachment', null, qrValue)),
    signature: el(
      'cac:Signature',
      null,
      text('cbc:ID', 'urn:oasis:names:specification:ubl:signature:Invoice'),
      text('cbc:SignatureMethod', 'urn:oasis:names:specification:ubl:dsig:enveloped:xades'),
    ),
  };
  const root = buildInvoiceTree(input, analysis, uuid, slots);

  const hashBytes = invoiceHashBytes(root, new Set<XmlNode>([slots.extensions, slots.qr, slots.signature]));
  const invoiceHash = hashBytes.toString('base64');
  const signature = ecdsaSign('sha256', hashBytes, privateKey).toString('base64');

  const props = signedProperties(cert, formatSigningTime(options.signingTime ?? new Date()));
  const propsDigest = signedPropertiesDigest(serialize(props, SIGNED_PROPERTIES_DEPTH, { selfCloseEmpty: true }));
  extensions.raw = serialize(extensionsBlock(invoiceHash, signature, cert, props, propsDigest), 1, { selfCloseEmpty: true });

  const totals = totalsFromAnalysis(analysis);
  const qr = encodeQr({
    sellerName: input.seller.name.trim(),
    vatNumber: input.seller.vatNumber,
    // Same local time as cbc:IssueDate/cbc:IssueTime, without a zone, as in ZATCA's samples. With a "Z" the
    // ZATCA API warns invoiceTimeStamp_QRCODE_INVALID (KSA-25).
    timestamp: `${input.issueDate}T${input.issueTime}`,
    // The amount due (BT-115), after the prepayments. ZATCA's SDK warns when it is the total with VAT instead.
    total: totals.payable,
    vatTotal: totals.vat,
    invoiceHash,
    signature,
    publicKey: cert.publicKey,
    certificateSignature: cert.signature,
  });
  qrValue.children = [qr];

  const warnings = [...analysis.warnings, ...certificateWarnings(input, cert)];
  return { xml: `${XML_DECLARATION}${serialize(root)}\n`, invoiceHash, uuid, totals, warnings, signature, qr };
}

/** Generates an EC secp256k1 key pair, the curve ZATCA requires, as PEM strings. */
export function generateKeyPair(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'secp256k1',
    privateKeyEncoding: { type: 'sec1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return { privateKey, publicKey };
}
