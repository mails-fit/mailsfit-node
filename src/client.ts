/**
 * EmailZeno client — method surface per `sdks/CONTRACT.md` §2.
 */

import { HttpClient } from './http.js';
import { EmailZenoError } from './errors.js';
import type {
  AutoresponderConnection,
  AutoresponderList,
  AutoresponderPush,
  AutoresponderPushRequest,
  JobListResponse,
  JobResultsResponse,
  JobStatus,
  JobStatusEnvelope,
  PingResult,
  Usage,
  UsageSeries,
  VerifyBulkResponse,
  VerifyResult,
  VerifyResultWithHelpers,
} from './models.js';
import { isBulkJobTestModeResult } from './models.js';

export interface EmailZenoOptions {
  /** Default `https://app.emailzeno.com/api`. MUST be https unless `allowInsecure`. */
  baseUrl?: string;
  /** Per-request timeout in milliseconds. Default 15000. */
  timeout?: number;
  /** Timeout in milliseconds for bulk submit requests. Default 60000. */
  bulkTimeout?: number;
  /** Max retry attempts for idempotent GETs. Default 2. */
  maxRetries?: number;
  userAgent?: string;
  /** Allow a non-https `baseUrl`. Not recommended — the Bearer key would ride an insecure scheme. */
  allowInsecure?: boolean;
  /** Injectable fetch implementation, primarily for testing. */
  fetchImpl?: typeof fetch;
}

export interface ListJobsParams {
  status?: string;
  since?: string;
  page?: number;
  perPage?: number;
}

export interface GetJobResultsParams {
  page?: number;
  perPage?: number;
}

const DEFAULT_BASE_URL = 'https://app.emailzeno.com/api';
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_BULK_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 2;

/** `waitForJob` polling defaults (CONTRACT §6 — mandatory timeout, never infinite). */
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_WAIT_TIMEOUT_MS = 300_000;

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled']);

function validateEmail(email: string): void {
  if (!email || typeof email !== 'string' || email.trim().length === 0) {
    throw new EmailZenoError('email must be a non-empty string');
  }
}

function csvToEmails(csv: string): string[] {
  return csv
    .split(/\r?\n|,/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/** Namespace for permission-gated autoresponder integration endpoints. */
class AutorespondersNamespace {
  constructor(private readonly http: HttpClient) {}

  async listConnections(): Promise<AutoresponderConnection[]> {
    return this.http.request<AutoresponderConnection[]>({
      method: 'GET',
      path: '/v1/autoresponders/connections',
      retryable: true,
    });
  }

  async listLists(connectionId: number | string): Promise<AutoresponderList[]> {
    if (connectionId === undefined || connectionId === null || connectionId === '') {
      throw new EmailZenoError('connectionId is required');
    }
    return this.http.request<AutoresponderList[]>({
      method: 'GET',
      path: `/v1/autoresponders/connections/${encodeURIComponent(String(connectionId))}/lists`,
      retryable: true,
    });
  }

  /** Never auto-retried — retrying would duplicate ESP writes (CONTRACT §5). */
  async pushJob(jobId: number | string, request: AutoresponderPushRequest): Promise<AutoresponderPush> {
    if (jobId === undefined || jobId === null || jobId === '') {
      throw new EmailZenoError('jobId is required');
    }
    return this.http.request<AutoresponderPush>({
      method: 'POST',
      path: `/v1/autoresponders/jobs/${encodeURIComponent(String(jobId))}/push`,
      retryable: false,
      body: {
        connection_id: request.connectionId,
        list_id: request.listId,
        filters: request.filters ?? undefined,
        tags: request.tags ?? undefined,
      },
    });
  }

  async getPush(id: number | string): Promise<AutoresponderPush> {
    if (id === undefined || id === null || id === '') {
      throw new EmailZenoError('id is required');
    }
    return this.http.request<AutoresponderPush>({
      method: 'GET',
      path: `/v1/autoresponders/pushes/${encodeURIComponent(String(id))}`,
      retryable: true,
    });
  }
}

/**
 * Official EmailZeno client.
 *
 * ```ts
 * import EmailZeno from 'emailzeno';
 * const client = new EmailZeno('ec_live_...');
 * const result = await client.verify('someone@example.com');
 * ```
 */
export class EmailZeno {
  private readonly http: HttpClient;
  private readonly bulkTimeout: number;
  readonly autoresponders: AutorespondersNamespace;

  constructor(apiKey: string, options: EmailZenoOptions = {}) {
    if (!apiKey || typeof apiKey !== 'string') {
      throw new EmailZenoError('apiKey is required');
    }
    const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.bulkTimeout = options.bulkTimeout ?? DEFAULT_BULK_TIMEOUT_MS;
    this.http = new HttpClient({
      apiKey,
      baseUrl,
      timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
      bulkTimeout: this.bulkTimeout,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
      userAgent: options.userAgent,
      allowInsecure: options.allowInsecure ?? false,
      fetchImpl: options.fetchImpl,
    });
    this.autoresponders = new AutorespondersNamespace(this.http);
  }

  /** Credit-mutating → never auto-retried (CONTRACT §5). */
  async verify(email: string, deepProbe = false): Promise<VerifyResultWithHelpers> {
    validateEmail(email);
    const result = await this.http.request<VerifyResult>({
      method: 'POST',
      path: '/v1/verify',
      retryable: false,
      body: { email, deep_probe: deepProbe },
    });
    return decorateVerifyResult(result);
  }

  /**
   * Submit a bulk verification job. `emails` may be an array (≤100000) or a
   * CSV string, split SDK-side before sending — the server rejects a raw
   * string (422). Credit-mutating → never auto-retried.
   *
   * Returns a `BulkJob` handle in live mode (HTTP 202, no `results`), or an
   * inlined completed result in test mode (`ec_test_` keys) — see CONTRACT §11.
   * Use {@link isBulkJobTestModeResult} to discriminate.
   */
  async verifyBulk(emails: string[] | string, deepProbe = false): Promise<VerifyBulkResponse> {
    const emailList = Array.isArray(emails) ? emails : csvToEmails(emails);
    if (emailList.length === 0) {
      throw new EmailZenoError('emails must not be empty');
    }
    if (emailList.length > 100_000) {
      throw new EmailZenoError('emails must not exceed 100000 entries');
    }
    const response = await this.http.request<VerifyBulkResponse>({
      method: 'POST',
      path: '/v1/verify/bulk',
      retryable: false,
      timeoutMs: this.bulkTimeout,
      body: { emails: emailList, deep_probe: deepProbe },
    });
    if (isBulkJobTestModeResult(response)) {
      response.results = response.results.map(decorateVerifyResult);
    }
    return response;
  }

  async getJob(id: number | string): Promise<JobStatus> {
    if (id === undefined || id === null || id === '') {
      throw new EmailZenoError('id is required');
    }
    const envelope = await this.http.request<JobStatusEnvelope>({
      method: 'GET',
      path: `/v1/jobs/${encodeURIComponent(String(id))}`,
      retryable: true,
    });
    return envelope.job;
  }

  async listJobs(params: ListJobsParams = {}): Promise<JobListResponse> {
    return this.http.request<JobListResponse>({
      method: 'GET',
      path: '/v1/jobs',
      retryable: true,
      query: {
        status: params.status,
        since: params.since,
        page: params.page ?? 1,
        per_page: params.perPage ?? 20,
      },
    });
  }

  async getJobResults(id: number | string, params: GetJobResultsParams = {}): Promise<JobResultsResponse> {
    if (id === undefined || id === null || id === '') {
      throw new EmailZenoError('id is required');
    }
    const response = await this.http.request<JobResultsResponse>({
      method: 'GET',
      path: `/v1/jobs/${encodeURIComponent(String(id))}/results`,
      retryable: true,
      query: {
        page: params.page ?? 1,
        per_page: params.perPage ?? 50,
      },
    });
    response.data = (response.data ?? []).map(decorateVerifyResult);
    return response;
  }

  /** Returns the raw CSV export body as a string. */
  async exportJobResults(id: number | string): Promise<string> {
    if (id === undefined || id === null || id === '') {
      throw new EmailZenoError('id is required');
    }
    return this.http.request<string>({
      method: 'GET',
      path: `/v1/jobs/${encodeURIComponent(String(id))}/results/export`,
      retryable: true,
      responseType: 'text',
    });
  }

  async ping(): Promise<PingResult> {
    return this.http.request<PingResult>({
      method: 'GET',
      path: '/v1/ping',
      retryable: true,
    });
  }

  async getUsage(): Promise<Usage> {
    return this.http.request<Usage>({
      method: 'GET',
      path: '/v1/usage',
      retryable: true,
    });
  }

  async getUsageSeries(days = 30): Promise<UsageSeries> {
    return this.http.request<UsageSeries>({
      method: 'GET',
      path: '/v1/usage/series',
      retryable: true,
      query: { days },
    });
  }

  /**
   * Polls `getJob(id)` until a terminal state. Exits on ANY terminal state
   * (`completed`, `failed`, `cancelled`) — resolves on `completed`, throws
   * on `failed`/`cancelled`. Caps total polls via a mandatory `timeout`
   * (a failed job never reaches `completed`, so this never polls forever).
   */
  async waitForJob(
    jobId: number | string,
    options: { pollInterval?: number; timeout?: number } = {},
  ): Promise<JobStatus> {
    const pollInterval = options.pollInterval ?? DEFAULT_POLL_INTERVAL_MS;
    const timeout = options.timeout ?? DEFAULT_WAIT_TIMEOUT_MS;
    const deadline = Date.now() + timeout;

    for (;;) {
      const job = await this.getJob(jobId);
      const status = String(job.status);
      if (TERMINAL_STATUSES.has(status)) {
        if (status === 'failed' || status === 'cancelled') {
          throw new EmailZenoError(
            `Job ${jobId} ended with status "${status}"${job.error_message ? `: ${job.error_message}` : ''}`,
            { body: job },
          );
        }
        return job;
      }
      if (Date.now() + pollInterval > deadline) {
        throw new EmailZenoError(`Timed out waiting for job ${jobId} after ${timeout}ms (last status: ${status})`);
      }
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }
  }
}

/** Attaches `isDeliverable`/`isRisky`/`isValid` helpers to a VerifyResult (CONTRACT §6). */
function decorateVerifyResult(result: VerifyResult): VerifyResultWithHelpers {
  const decorated = result as VerifyResultWithHelpers;
  Object.defineProperties(decorated, {
    isDeliverable: {
      value: () => decorated.state === 'deliverable',
      enumerable: false,
    },
    isRisky: {
      value: () => decorated.state === 'risky',
      enumerable: false,
    },
    isValid: {
      value: () => decorated.status === 'valid',
      enumerable: false,
    },
  });
  return decorated;
}

export default EmailZeno;
