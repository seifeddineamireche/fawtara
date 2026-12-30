import type { Csr, ZatcaEnvironment } from './csr.js';
import { normalizeCertificate } from './certificate.js';

/** Base URLs of the ZATCA e-invoicing APIs. */
export const ZATCA_API_URLS: Readonly<Record<ZatcaEnvironment, string>> = {
  sandbox: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal',
  simulation: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation',
  production: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/core',
};

/** A CSID: the certificate token and secret ZATCA returns. They are the user name and password of the other calls. */
export interface ZatcaCredentials {
  binarySecurityToken: string;
  secret: string;
}

export interface CsidResponse extends ZatcaCredentials {
  /** Request id. The compliance one is needed to request the production CSID. */
  requestId: string;
  /** For example "ISSUED". */
  dispositionMessage: string;
  /** The issued certificate, base64 DER: use it as `Signer.certificate`. */
  certificate: string;
  /** Parsed response body. */
  body: unknown;
}

export interface ZatcaMessage {
  type: string;
  code: string;
  category: string;
  message: string;
  status: string;
}

export interface ZatcaValidationResults {
  status: string;
  infoMessages: ZatcaMessage[];
  warningMessages: ZatcaMessage[];
  errorMessages: ZatcaMessage[];
}

export interface SubmissionResult {
  httpStatus: number;
  /** True when ZATCA accepted the invoice: HTTP 200, or 202 (accepted with warnings). */
  accepted: boolean;
  /** `clearanceStatus` or `reportingStatus`, for example CLEARED, NOT_CLEARED, REPORTED or NOT_REPORTED. */
  status: string | undefined;
  validationResults: ZatcaValidationResults;
  /** Clearance only: the invoice as cleared and stamped by ZATCA. This is the one to keep and send to the buyer. */
  clearedInvoice: string | undefined;
  /** Parsed response body. */
  body: unknown;
}

/** The parts of a signed invoice the APIs need. A `SignedInvoice` fits. */
export interface InvoiceSubmission {
  xml: string;
  invoiceHash: string;
  uuid: string;
}

export interface ZatcaClientOptions {
  environment: ZatcaEnvironment;
  /** Overrides the environment's base URL. */
  baseUrl?: string;
  /** Language of the validation messages. Default `en`. */
  language?: 'en' | 'ar';
  /** Request timeout in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** Fetch implementation. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

/** HTTP error from the ZATCA API (or a network failure, with status 0). */
export class ZatcaApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = 'ZatcaApiError';
    this.status = status;
    this.body = body;
  }
}

const EMPTY_RESULTS: ZatcaValidationResults = { status: '', infoMessages: [], warningMessages: [], errorMessages: [] };

function basicAuth(credentials: ZatcaCredentials): string {
  return `Basic ${Buffer.from(`${credentials.binarySecurityToken}:${credentials.secret}`, 'utf8').toString('base64')}`;
}

function csrValue(csr: Omit<Csr, 'warnings'> | string): string {
  if (typeof csr !== 'string') return csr.base64;
  return csr.includes('-----BEGIN CERTIFICATE REQUEST-----') ? Buffer.from(csr, 'utf8').toString('base64') : csr.replace(/\s+/g, '');
}

function summarize(body: unknown): string {
  const text = typeof body === 'string' ? body : (JSON.stringify(body) ?? '(empty body)');
  return text.length > 500 ? `${text.slice(0, 500)}...` : text;
}

function messages(value: unknown): ZatcaMessage[] {
  return Array.isArray(value) ? (value as ZatcaMessage[]) : [];
}

/**
 * Client for the ZATCA e-invoicing APIs: onboarding (compliance and production CSIDs), compliance checks,
 * reporting (simplified invoices) and clearance (standard invoices).
 */
export class ZatcaClient {
  readonly baseUrl: string;
  private readonly language: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ZatcaClientOptions) {
    const base = options.baseUrl ?? ZATCA_API_URLS[options.environment];
    if (!base) throw new TypeError('Unknown ZATCA environment.');
    this.baseUrl = base.replace(/\/+$/, '');
    this.language = options.language ?? 'en';
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  /** Step 1 of onboarding: sends the CSR with the OTP from the Fatoora portal and returns the compliance CSID. */
  requestComplianceCsid(request: { csr: Omit<Csr, 'warnings'> | string; otp: string }): Promise<CsidResponse> {
    return this.csid('POST', '/compliance', { csr: csrValue(request.csr) }, { OTP: request.otp });
  }

  /** Step 2 of onboarding: checks a sample invoice, signed with the compliance certificate. */
  checkCompliance(credentials: ZatcaCredentials, invoice: InvoiceSubmission): Promise<SubmissionResult> {
    return this.submit('/compliance/invoices', credentials, invoice, {});
  }

  /** Step 3 of onboarding: exchanges the compliance CSID for the production CSID, once the compliance checks passed. */
  requestProductionCsid(credentials: ZatcaCredentials, complianceRequestId: string): Promise<CsidResponse> {
    return this.csid('POST', '/production/csids', { compliance_request_id: complianceRequestId }, { Authorization: basicAuth(credentials) });
  }

  /** Renews a production CSID with a new CSR and an OTP. */
  renewProductionCsid(credentials: ZatcaCredentials, request: { csr: Omit<Csr, 'warnings'> | string; otp: string }): Promise<CsidResponse> {
    return this.csid('PATCH', '/production/csids', { csr: csrValue(request.csr) }, { OTP: request.otp, Authorization: basicAuth(credentials) });
  }

  /** Reports a simplified (B2C) invoice, within 24 hours of issuing it. */
  reportInvoice(credentials: ZatcaCredentials, invoice: InvoiceSubmission): Promise<SubmissionResult> {
    return this.submit('/invoices/reporting/single', credentials, invoice, { 'Clearance-Status': '0' });
  }

  /** Clears a standard (B2B) invoice before it is sent to the buyer. */
  clearInvoice(credentials: ZatcaCredentials, invoice: InvoiceSubmission): Promise<SubmissionResult> {
    return this.submit('/invoices/clearance/single', credentials, invoice, { 'Clearance-Status': '1' });
  }

  private async request(method: string, path: string, body: unknown, headers: Record<string, string>): Promise<{ status: number; text: string; body: unknown }> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Accept-Language': this.language,
          'Accept-Version': 'V2',
          ...headers,
        },
        body: JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new ZatcaApiError(`ZATCA API request failed: ${reason}`, 0, undefined);
    }
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      // Not JSON: keep the text.
    }
    return { status: response.status, text, body: parsed };
  }

  private async csid(method: string, path: string, payload: unknown, headers: Record<string, string>): Promise<CsidResponse> {
    const { status, text, body } = await this.request(method, path, payload, headers);
    const data = (body ?? {}) as Record<string, unknown>;
    if (status !== 200 || typeof data.binarySecurityToken !== 'string' || typeof data.secret !== 'string') {
      throw new ZatcaApiError(`ZATCA returned HTTP ${status} for ${method} ${path}: ${summarize(body)}`, status, body);
    }
    // Read the id from the raw text: as a JSON number it could be too large for a double.
    const requestId = /"requestID"\s*:\s*"?(\d+)/.exec(text)?.[1] ?? String(data.requestID ?? '');
    return {
      requestId,
      dispositionMessage: String(data.dispositionMessage ?? ''),
      binarySecurityToken: data.binarySecurityToken,
      secret: data.secret,
      certificate: normalizeCertificate(data.binarySecurityToken),
      body,
    };
  }

  private async submit(path: string, credentials: ZatcaCredentials, invoice: InvoiceSubmission, headers: Record<string, string>): Promise<SubmissionResult> {
    const payload = { invoiceHash: invoice.invoiceHash, uuid: invoice.uuid, invoice: Buffer.from(invoice.xml, 'utf8').toString('base64') };
    const { status, body } = await this.request('POST', path, payload, { ...headers, Authorization: basicAuth(credentials) });
    if (status === 303) {
      throw new ZatcaApiError('ZATCA answered 303: clearance is switched off for this taxpayer, report the invoice instead.', status, body);
    }
    const data = body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined;
    const results = data?.validationResults as Partial<ZatcaValidationResults> | undefined;
    // 400 is a rejected invoice and 409 a duplicate: both come with validation results.
    if (![200, 202, 400, 409].includes(status) || !results) {
      throw new ZatcaApiError(`ZATCA returned HTTP ${status} for POST ${path}: ${summarize(body)}`, status, body);
    }
    const cleared = typeof data?.clearedInvoice === 'string' ? Buffer.from(data.clearedInvoice, 'base64').toString('utf8') : undefined;
    return {
      httpStatus: status,
      accepted: (status === 200 || status === 202) && results.status !== 'ERROR',
      status: (data?.clearanceStatus ?? data?.reportingStatus ?? undefined) as string | undefined,
      validationResults: {
        ...EMPTY_RESULTS,
        status: String(results.status ?? ''),
        infoMessages: messages(results.infoMessages),
        warningMessages: messages(results.warningMessages),
        errorMessages: messages(results.errorMessages),
      },
      clearedInvoice: cleared,
      body,
    };
  }
}
