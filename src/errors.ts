/** Base class for every error thrown by this SDK. */
export class MailsFitError extends Error {
  override name = "MailsFitError";
}

/** The request never got an HTTP response: DNS, connection, TLS or timeout failure. */
export class ApiConnectionError extends MailsFitError {
  override name = "ApiConnectionError";
}

/** A polling helper gave up before the job finished. `last` holds the latest (unfinished) object. */
export class WaitTimeoutError extends MailsFitError {
  override name = "WaitTimeoutError";
  readonly last: unknown;

  constructor(message: string, last: unknown) {
    super(message);
    this.last = last;
  }
}

/** Fields shared by every HTTP error. */
export interface ApiErrorInit {
  status: number;
  code?: string | undefined;
  message: string;
  requestId?: string | undefined;
  body?: unknown;
}

/** The API answered with a non-2xx status. Specific statuses use the subclasses below. */
export class ApiError extends MailsFitError {
  override name = "ApiError";
  /** HTTP status code. */
  readonly status: number;
  /** Machine-readable error code from the body (e.g. `insufficient_credits`), when sent. */
  readonly code: string | undefined;
  /** Value of the `X-Request-Id` response header, when sent. */
  readonly requestId: string | undefined;
  /** Parsed response body (JSON when possible, else text). */
  readonly body: unknown;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId;
    this.body = init.body;
  }
}

/** 400 or 422: the request was malformed or a field was invalid. */
export class ValidationError extends ApiError {
  override name = "ValidationError";
}
/** 401: missing, unknown or revoked API key. */
export class AuthenticationError extends ApiError {
  override name = "AuthenticationError";
}
/** 402: the credit balance cannot cover the request. */
export class InsufficientCreditsError extends ApiError {
  override name = "InsufficientCreditsError";
}
/** 403: the key lacks a scope, or the account email is not confirmed. */
export class PermissionError extends ApiError {
  override name = "PermissionError";
}
/** 404: no such resource (or it belongs to another account). */
export class NotFoundError extends ApiError {
  override name = "NotFoundError";
}
/** 429: rate limited or a quota is used up. */
export class RateLimitError extends ApiError {
  override name = "RateLimitError";
  /** Seconds to wait before retrying, from `Retry-After` (or the body), when sent. */
  readonly retryAfter: number | undefined;

  constructor(init: ApiErrorInit & { retryAfter?: number | undefined }) {
    super(init);
    this.retryAfter = init.retryAfter;
  }
}

/** Builds the error subclass matching an HTTP status. */
export function errorFromStatus(
  init: ApiErrorInit & { retryAfter?: number | undefined },
): ApiError {
  switch (init.status) {
    case 400:
    case 422:
      return new ValidationError(init);
    case 401:
      return new AuthenticationError(init);
    case 402:
      return new InsufficientCreditsError(init);
    case 403:
      return new PermissionError(init);
    case 404:
      return new NotFoundError(init);
    case 429:
      return new RateLimitError(init);
    default:
      return new ApiError(init);
  }
}
