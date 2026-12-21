import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { ZatcaApiError, ZatcaClient, ZATCA_API_URLS } from '../src/api.js';
import { makeTestSigner } from './helpers.js';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function mockFetch(status: number, body: unknown, calls: Call[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? 'GET',
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body)),
    });
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(status === 303 ? null : text, { status });
  }) as typeof fetch;
}

const testCert = makeTestSigner().certificateDer.toString('base64');
// The API returns the base64 certificate encoded once more as base64.
const token = Buffer.from(testCert, 'utf8').toString('base64');
const credentials = { binarySecurityToken: token, secret: 'c2VjcmV0' };
const basic = `Basic ${Buffer.from(`${token}:c2VjcmV0`).toString('base64')}`;
const invoice = { xml: '<Invoice>فاتورة</Invoice>', invoiceHash: 'aGFzaA==', uuid: '3cf5ee18-ee25-44ea-a444-2c37ba7f28be' };
const pem = '-----BEGIN CERTIFICATE REQUEST-----\nMIIB\n-----END CERTIFICATE REQUEST-----\n';

const validation = (status: string, warnings: unknown[] = [], errors: unknown[] = []) => ({
  infoMessages: [{ type: 'INFO', code: 'XSD_ZATCA_VALID', category: 'XSD validation', message: 'Complied with UBL 2.1 standards', status: 'PASS' }],
  warningMessages: warnings,
  errorMessages: errors,
  status,
});

describe('ZatcaClient', () => {
  it('uses the base URL of each environment', () => {
    assert.equal(new ZatcaClient({ environment: 'sandbox' }).baseUrl, ZATCA_API_URLS.sandbox);
    assert.equal(new ZatcaClient({ environment: 'production' }).baseUrl, 'https://gw-fatoora.zatca.gov.sa/e-invoicing/core');
    assert.equal(new ZatcaClient({ environment: 'simulation', baseUrl: 'http://localhost:8080/zatca/' }).baseUrl, 'http://localhost:8080/zatca');
  });

  it('requests a compliance CSID with the OTP', async () => {
    const calls: Call[] = [];
    const body = `{"requestID": 12345678901234567890, "dispositionMessage": "ISSUED", "binarySecurityToken": "${token}", "secret": "c2VjcmV0", "errors": null}`;
    const client = new ZatcaClient({ environment: 'sandbox', fetch: mockFetch(200, body, calls) });
    const csid = await client.requestComplianceCsid({ csr: pem, otp: '123456' });

    assert.equal(calls[0]!.url, `${ZATCA_API_URLS.sandbox}/compliance`);
    assert.equal(calls[0]!.method, 'POST');
    assert.equal(calls[0]!.headers.OTP, '123456');
    assert.equal(calls[0]!.headers['Accept-Version'], 'V2');
    assert.equal(calls[0]!.headers['Accept-Language'], 'en');
    assert.equal(calls[0]!.headers.Authorization, undefined);
    assert.equal(calls[0]!.body.csr, Buffer.from(pem).toString('base64'));

    // A request id beyond 2^53 is read from the raw text, not rounded.
    assert.equal(csid.requestId, '12345678901234567890');
    assert.equal(csid.dispositionMessage, 'ISSUED');
    assert.equal(csid.certificate, testCert);
    assert.equal(csid.secret, 'c2VjcmV0');
  });

  it('passes an already encoded CSR through', async () => {
    const calls: Call[] = [];
    const client = new ZatcaClient({ environment: 'sandbox', fetch: mockFetch(200, { requestID: 1, binarySecurityToken: token, secret: 's' }, calls) });
    await client.requestComplianceCsid({ csr: 'TUlJQg==', otp: '1' });
    await client.requestComplianceCsid({ csr: { pem, der: Buffer.alloc(0), base64: 'Q1NS' }, otp: '1' });
    assert.equal(calls[0]!.body.csr, 'TUlJQg==');
    assert.equal(calls[1]!.body.csr, 'Q1NS');
  });

  it('throws ZatcaApiError when the CSID is refused', async () => {
    const client = new ZatcaClient({ environment: 'sandbox', fetch: mockFetch(400, { errors: [{ code: 'Invalid-CSR', message: 'The provided CSR is invalid' }] }) });
    await assert.rejects(client.requestComplianceCsid({ csr: pem, otp: '000000' }), (error: unknown) => {
      assert.ok(error instanceof ZatcaApiError);
      assert.equal(error.status, 400);
      assert.match(error.message, /Invalid-CSR/);
      return true;
    });
  });

  it('requests and renews the production CSID with the right credentials', async () => {
    const calls: Call[] = [];
    const client = new ZatcaClient({ environment: 'simulation', fetch: mockFetch(200, { requestID: 30368, binarySecurityToken: token, secret: 's' }, calls) });
    const production = await client.requestProductionCsid(credentials, '1234567890123');
    await client.renewProductionCsid(credentials, { csr: pem, otp: '654321' });

    assert.equal(production.requestId, '30368');
    assert.equal(calls[0]!.url, `${ZATCA_API_URLS.simulation}/production/csids`);
    assert.equal(calls[0]!.method, 'POST');
    assert.equal(calls[0]!.headers.Authorization, basic);
    assert.deepEqual(calls[0]!.body, { compliance_request_id: '1234567890123' });
    assert.equal(calls[1]!.method, 'PATCH');
    assert.equal(calls[1]!.headers.OTP, '654321');
    assert.equal(calls[1]!.headers.Authorization, basic);
  });

  it('sends invoices as base64 with their hash and UUID', async () => {
    const calls: Call[] = [];
    const client = new ZatcaClient({ environment: 'sandbox', fetch: mockFetch(200, { validationResults: validation('PASS'), reportingStatus: 'REPORTED', clearanceStatus: null }, calls) });
    const compliance = await client.checkCompliance(credentials, invoice);
    await client.reportInvoice(credentials, invoice);

    assert.equal(calls[0]!.url, `${ZATCA_API_URLS.sandbox}/compliance/invoices`);
    assert.equal(calls[0]!.headers.Authorization, basic);
    assert.equal(calls[0]!.headers['Clearance-Status'], undefined);
    assert.deepEqual(calls[0]!.body, { invoiceHash: 'aGFzaA==', uuid: invoice.uuid, invoice: Buffer.from(invoice.xml, 'utf8').toString('base64') });
    assert.equal(compliance.accepted, true);
    assert.equal(compliance.status, 'REPORTED');
    assert.equal(compliance.validationResults.infoMessages[0]!.code, 'XSD_ZATCA_VALID');

    assert.equal(calls[1]!.url, `${ZATCA_API_URLS.sandbox}/invoices/reporting/single`);
    assert.equal(calls[1]!.headers['Clearance-Status'], '0');
  });

  it('reports accepted-with-warnings and rejected invoices without throwing', async () => {
    const warning = { type: 'WARNING', code: 'BR-KSA-98', category: 'KSA', message: 'Report within 24 hours', status: 'WARNING' };
    const error = { type: 'ERROR', code: 'BR-KSA-37', category: 'KSA', message: 'Building number', status: 'ERROR' };
    const warned = await new ZatcaClient({ environment: 'production', fetch: mockFetch(202, { validationResults: validation('WARNING', [warning]), reportingStatus: 'REPORTED' }) })
      .reportInvoice(credentials, invoice);
    assert.equal(warned.httpStatus, 202);
    assert.equal(warned.accepted, true);
    assert.equal(warned.validationResults.warningMessages[0]!.code, 'BR-KSA-98');

    const rejected = await new ZatcaClient({ environment: 'production', fetch: mockFetch(400, { validationResults: validation('ERROR', [], [error]), reportingStatus: 'NOT_REPORTED' }) })
      .reportInvoice(credentials, invoice);
    assert.equal(rejected.accepted, false);
    assert.equal(rejected.status, 'NOT_REPORTED');
    assert.equal(rejected.validationResults.errorMessages[0]!.code, 'BR-KSA-37');
  });

  it('returns the cleared invoice decoded', async () => {
    const calls: Call[] = [];
    const cleared = '<Invoice>مختومة</Invoice>';
    const client = new ZatcaClient({
      environment: 'production',
      fetch: mockFetch(200, { validationResults: validation('PASS'), clearanceStatus: 'CLEARED', clearedInvoice: Buffer.from(cleared).toString('base64') }, calls),
    });
    const result = await client.clearInvoice(credentials, invoice);
    assert.equal(calls[0]!.url, `${ZATCA_API_URLS.production}/invoices/clearance/single`);
    assert.equal(calls[0]!.headers['Clearance-Status'], '1');
    assert.equal(result.status, 'CLEARED');
    assert.equal(result.clearedInvoice, cleared);
  });

  it('throws when clearance is switched off, on server errors and on network failures', async () => {
    const isApiError = (status: number) => (error: unknown) => error instanceof ZatcaApiError && error.status === status;
    await assert.rejects(new ZatcaClient({ environment: 'production', fetch: mockFetch(303, null) }).clearInvoice(credentials, invoice), isApiError(303));
    await assert.rejects(new ZatcaClient({ environment: 'production', fetch: mockFetch(500, 'Internal error') }).reportInvoice(credentials, invoice), isApiError(500));
    await assert.rejects(new ZatcaClient({ environment: 'production', fetch: mockFetch(401, '') }).reportInvoice(credentials, invoice), isApiError(401));
    const offline = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    await assert.rejects(new ZatcaClient({ environment: 'production', fetch: offline }).reportInvoice(credentials, invoice), isApiError(0));
  });
});
