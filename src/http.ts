/**
 * Low-level HTTP transport: request building, retry policy, and error
 * mapping. See `sdks/CONTRACT.md` §4 (error taxonomy) and §5 (retry
 * policy — GET-only, load-bearing, do not relax).
 */

import {
  AuthenticationError,
  ConnectionError,
  EmailZenoError,
  EmailZenoTimeoutError,
  InsufficientCreditsError,
  PermissionError,
  RateLimitError,
  ServiceUnavailableError,
  ValidationError,
} from './errors.js';

export type HttpMethod = 'GET' | 'POST';

export interface RequestOptions {
  method: HttpMethod;
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** Per-request timeout override in milliseconds. */
  timeoutMs?: number;
  /**
   * Whether this request may be auto-retried on 429/503/5xx. MUST be
   * false for credit-mutating / non-idempotent POSTs (verify, verifyBulk,
   * autoresponders.pushJob) — see CONTRACT §5.
   */
  retryable: boolean;
  /** Expected response body shape. Defaults to `'json'`. Use `'text'` for CSV export. */
  responseType?: 'json' | 'text';
}

export interface HttpClientConfig {
  apiKey: string;
  baseUrl: string;
  timeout: number;
  bulkTimeout: number;
  maxRetries: number;
  userAgent?: string;
  allowInsecure: boolean;
  /** Injectable fetch implementation, primarily for testing. */
  fetchImpl?: typeof fetch;
}

const SDK_VERSION = '0.1.0';
const DEFAULT_BACKOFF_BASE_MS = 250;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildUrl(baseUrl: string, path: string, query?: RequestOptions['query']): string {
  const url = new URL(path.replace(/^\//, ''), baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds)) return seconds;
  const dateMs = Date.parse(headerValue);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, (dateMs - Date.now()) / 1000);
  }
  return undefined;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** Maps an HTTP error response to the appropriate typed EmailZenoError subclass. */
function mapErrorResponse(status: number, body: unknown, retryAfter?: number): EmailZenoError {
  const parsedBody = isPlainObject(body) ? body : undefined;
  const message =
    (parsedBody && typeof parsedBody.message === 'string' && parsedBody.message) ||
    `Request failed with status ${status}`;
  const code = parsedBody && typeof parsedBody.code === 'string' ? parsedBody.code : undefined;

  switch (status) {
    case 401:
      return new AuthenticationError(message, { status, code, body });
    case 402: {
      const required = parsedBody && typeof parsedBody.required === 'number' ? parsedBody.required : undefined;
      const balance = parsedBody && typeof parsedBody.balance === 'number' ? parsedBody.balance : undefined;
      return new InsufficientCreditsError(message, { status, code, body, required, balance });
    }
    case 403:
      return new PermissionError(message, { status, code, body });
    case 422: {
      const errors =
        parsedBody && isPlainObject(parsedBody.errors)
          ? (parsedBody.errors as Record<string, string[]>)
          : undefined;
      return new ValidationError(message, { status, code, body, errors });
    }
    case 429:
      return new RateLimitError(message, { status, code, body, retryAfter });
    case 503:
    case 504:
      return new ServiceUnavailableError(message, { status, code, body });
    default:
      return new EmailZenoError(message, { status, code, body });
  }
}

/** Thin wrapper around `fetch` implementing auth, timeouts, retries, and error mapping. */
export class HttpClient {
  private readonly config: HttpClientConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config: HttpClientConfig) {
    if (!config.apiKey) {
      throw new EmailZenoError('apiKey is required');
    }
    const url = new URL(config.baseUrl);
    if (url.protocol !== 'https:' && !config.allowInsecure) {
      throw new EmailZenoError(
        `Refusing to use non-https baseUrl "${config.baseUrl}" — pass { allowInsecure: true } to override (not recommended, leaks the Bearer key over an insecure scheme).`,
      );
    }
    this.config = config;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async request<T>(options: RequestOptions): Promise<T> {
    const attempts = options.retryable ? this.config.maxRetries + 1 : 1;
    let lastError: unknown;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await this.attempt<T>(options);
      } catch (error) {
        lastError = error;
        if (!options.retryable) throw error;
        if (!this.isRetryable(error) || attempt === attempts - 1) {
          throw error;
        }
        const delayMs = this.computeDelayMs(error, attempt);
        await sleep(delayMs);
      }
    }

    // Unreachable in practice — attempts >= 1 always returns or throws above.
    throw lastError instanceof Error ? lastError : new EmailZenoError('Request failed');
  }

  private isRetryable(error: unknown): boolean {
    if (error instanceof RateLimitError) return true;
    if (error instanceof ServiceUnavailableError) return true;
    if (error instanceof EmailZenoError && error.status !== undefined && error.status >= 500) {
      return true;
    }
    return false;
  }

  private computeDelayMs(error: unknown, attempt: number): number {
    if (error instanceof RateLimitError && error.retryAfter !== undefined) {
      return Math.max(0, error.retryAfter * 1000);
    }
    return DEFAULT_BACKOFF_BASE_MS * 2 ** attempt;
  }

  private async attempt<T>(options: RequestOptions): Promise<T> {
    const url = buildUrl(this.config.baseUrl, options.path, options.query);
    const timeoutMs = options.timeoutMs ?? this.config.timeout;
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.apiKey}`,
      Accept: 'application/json',
      'User-Agent': this.config.userAgent ?? `emailzeno-node/${SDK_VERSION}`,
    };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: options.method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new EmailZenoTimeoutError(`Request to ${options.path} timed out after ${timeoutMs}ms`, {
          cause: error,
        });
      }
      throw new ConnectionError(`Failed to reach ${this.config.baseUrl}`, { cause: error });
    } finally {
      clearTimeout(timeoutHandle);
    }

    const contentType = response.headers.get('content-type') ?? '';
    const wantsText = options.responseType === 'text';
    const isJson = !wantsText && contentType.includes('application/json');
    const rawBody = isJson ? await response.json().catch(() => undefined) : await response.text();

    if (!response.ok) {
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
      // Error bodies are always JSON regardless of the success responseType.
      const errorBody =
        !isJson && contentType.includes('application/json')
          ? this.tryParseJson(rawBody as string)
          : rawBody;
      throw mapErrorResponse(response.status, errorBody, retryAfter);
    }

    return rawBody as T;
  }

  private tryParseJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}
