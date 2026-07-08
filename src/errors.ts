/**
 * Error taxonomy for the EmailZeno SDK.
 *
 * Every API error is *thrown*, never returned. All exceptions extend
 * {@link EmailZenoError}. See `sdks/CONTRACT.md` section 4 for the
 * canonical mapping this module implements.
 */

/** Base exception for all EmailZeno SDK errors. */
export class EmailZenoError extends Error {
  /** HTTP status code, if the error originated from an API response. */
  readonly status?: number;
  /** Server-provided error code, if present (e.g. `missing_permission`). */
  readonly code?: string;
  /** The raw parsed response body, if present. */
  readonly body?: unknown;

  constructor(
    message: string,
    options: { status?: number; code?: string; body?: unknown; cause?: unknown } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = this.constructor.name;
    this.status = options.status;
    this.code = options.code;
    this.body = options.body;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Raised on HTTP 401 — invalid or missing API key. */
export class AuthenticationError extends EmailZenoError {}

/** Raised on HTTP 402 — account lacks credits for the request. */
export class InsufficientCreditsError extends EmailZenoError {
  readonly required?: number;
  readonly balance?: number;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      body?: unknown;
      cause?: unknown;
      required?: number;
      balance?: number;
    } = {},
  ) {
    super(message, options);
    this.required = options.required;
    this.balance = options.balance;
  }
}

/** Raised on HTTP 403 — the API key lacks a required permission. */
export class PermissionError extends EmailZenoError {}

/** Raised on HTTP 422 — request failed server-side validation. */
export class ValidationError extends EmailZenoError {
  readonly errors: Record<string, string[]>;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      body?: unknown;
      cause?: unknown;
      errors?: Record<string, string[]>;
    } = {},
  ) {
    super(message, options);
    this.errors = options.errors ?? {};
  }
}

/** Raised on HTTP 429 — rate limit exceeded. */
export class RateLimitError extends EmailZenoError {
  /** Seconds to wait before retrying, from the `Retry-After` header, if present. */
  readonly retryAfter?: number;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      body?: unknown;
      cause?: unknown;
      retryAfter?: number;
    } = {},
  ) {
    super(message, options);
    this.retryAfter = options.retryAfter;
  }
}

/** Raised on HTTP 503/504 — engine/SMTP unavailable or upstream timeout. */
export class ServiceUnavailableError extends EmailZenoError {}

/** Raised when a request exceeds the configured client timeout. */
export class EmailZenoTimeoutError extends EmailZenoError {
  constructor(message = 'Request timed out', options: { cause?: unknown } = {}) {
    super(message, options);
  }
}

/** Raised on transport/connection failure (e.g. DNS, TCP refused). */
export class ConnectionError extends EmailZenoError {
  constructor(message = 'Connection failed', options: { cause?: unknown } = {}) {
    super(message, options);
  }
}
