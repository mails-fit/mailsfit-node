import { ApiConnectionError, type ApiError, errorFromStatus, MailsFitError } from "./errors";
import { VERSION } from "./version";

/** Options accepted by the client constructor. */
export interface ClientOptions {
  /** API key (`mf_live_…`). Defaults to the `MAILSFIT_API_KEY` environment variable. */
  apiKey?: string | undefined;
  /** Defaults to `https://api.mails.fit`. Must be https unless `allowInsecure` is set. */
  baseUrl?: string;
  /** Per-request timeout in milliseconds. Default 30 000. */
  timeout?: number;
  /** Retries for 429, 503 and (GET only) network errors. Default 2. */
  maxRetries?: number;
  /** Allow a plain http `baseUrl` (local testing only). */
  allowInsecure?: boolean;
  /** Custom fetch implementation; defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

export interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  /** JSON body. */
  json?: unknown;
  /** Multipart body; sets its own content type. */
  form?: FormData;
  headers?: Record<string, string | undefined>;
}

const DEFAULT_BASE_URL = "https://api.mails.fit";
const MAX_BACKOFF_MS = 8_000;
const MAX_RETRY_AFTER_MS = 60_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Parses `Retry-After` (seconds or HTTP date) into seconds. */
export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, (date - Date.now()) / 1000);
}

/** Exponential backoff with full jitter, capped. `attempt` starts at 0. */
function backoffMs(attempt: number): number {
  return Math.random() * Math.min(MAX_BACKOFF_MS, 500 * 2 ** attempt);
}

/** Low-level HTTP transport shared by all resources. Not part of the public API. */
export class HttpTransport {
  readonly #apiKey: string | undefined;
  readonly baseUrl: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly #fetch: typeof fetch;

  constructor(options: ClientOptions = {}) {
    this.#apiKey = options.apiKey ?? readEnvKey();
    const base = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    let url: URL;
    try {
      url = new URL(base);
    } catch {
      throw new MailsFitError(`Invalid baseUrl: ${base}`);
    }
    if (url.protocol !== "https:" && !(options.allowInsecure && url.protocol === "http:")) {
      throw new MailsFitError("baseUrl must use https (set allowInsecure for local testing)");
    }
    this.baseUrl = base;
    this.timeout = options.timeout ?? 30_000;
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== "function") {
      throw new MailsFitError("No fetch implementation found; use Node 18+ or pass options.fetch");
    }
    this.#fetch = f;
  }

  /** Sends a request and returns the raw successful `Response`. Throws `ApiError` on non-2xx. */
  async raw(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(options.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `mailsfit-node/${VERSION}`,
    };
    if (this.#apiKey) headers.Authorization = `Bearer ${this.#apiKey}`;
    for (const [k, v] of Object.entries(options.headers ?? {})) {
      if (v !== undefined) headers[k] = v;
    }
    let body: BodyInit | undefined;
    if (options.form) {
      body = options.form;
    } else if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.json);
    }

    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.#fetch(url, {
          method,
          headers,
          body,
          signal: AbortSignal.timeout(this.timeout),
        });
      } catch (err) {
        if (method === "GET" && attempt < this.maxRetries) {
          await sleep(backoffMs(attempt));
          continue;
        }
        const reason = err instanceof Error ? err.message : String(err);
        throw new ApiConnectionError(`${method} ${path} failed: ${reason}`, { cause: err });
      }
      if (res.ok) return res;

      const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
      if ((res.status === 429 || res.status === 503) && attempt < this.maxRetries) {
        await res.body?.cancel();
        const wait =
          retryAfter !== undefined
            ? Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS)
            : backoffMs(attempt);
        await sleep(wait);
        continue;
      }
      throw await toApiError(res, retryAfter);
    }
  }

  /** Sends a request and parses a JSON body (`undefined` for 204). */
  async json<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
    const res = await this.raw(method, path, options);
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new MailsFitError(`Expected JSON from ${method} ${path}, got: ${text.slice(0, 200)}`);
    }
  }
}

function readEnvKey(): string | undefined {
  // `process` is absent outside Node-like runtimes.
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  return env?.MAILSFIT_API_KEY || undefined;
}

/** Maps a failed response to a typed error. Handles `{error: {code, message}}` and `{error: "msg"}`. */
async function toApiError(res: Response, retryAfter: number | undefined): Promise<ApiError> {
  const text = await res.text().catch(() => "");
  let body: unknown = text;
  let code: string | undefined;
  let message = `HTTP ${res.status}`;
  try {
    body = JSON.parse(text);
  } catch {
    if (text) message = `HTTP ${res.status}: ${text.slice(0, 200)}`;
  }
  if (body && typeof body === "object") {
    const err = (body as { error?: unknown; retry_after?: unknown }).error;
    if (typeof err === "string") {
      message = err;
    } else if (err && typeof err === "object") {
      const e = err as { code?: unknown; message?: unknown };
      if (typeof e.code === "string") code = e.code;
      if (typeof e.message === "string") message = e.message;
    }
    const bodyRetry = (body as { retry_after?: unknown }).retry_after;
    if (retryAfter === undefined && typeof bodyRetry === "number") retryAfter = bodyRetry;
  }
  return errorFromStatus({
    status: res.status,
    code,
    message,
    requestId: res.headers.get("x-request-id") ?? undefined,
    body,
    retryAfter,
  });
}
