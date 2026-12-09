import { MailsFitError } from "./errors";
import { type ClientOptions, HttpTransport } from "./http-transport";
import {
  FinderTasks,
  Hooks,
  idempotencyHeader,
  Lists,
  Monitors,
  PlacementTests,
  pollUntil,
  Tools,
  type WaitOptions,
} from "./resources";
import type { BatchVerifyResponse, Credits, Enrichment, Verification } from "./types";

/** Options for `verify` and `verifyNoWait`. */
export interface VerifyOptions {
  /** Seconds (0–25) the server waits for the probe before answering `pending`. Server default 25. */
  wait?: number;
  /** Makes retries of the same request charge once (at most 200 characters). Default: random UUID. */
  idempotencyKey?: string;
}

/** Options for `verifyBatch`. */
export interface VerifyBatchOptions {
  /** Seconds (0–25) the server waits for the whole batch. */
  wait?: number;
  /** Item i uses `key:i`, so retries charge only new items (at most 190 characters). Default: random UUID. */
  idempotencyKey?: string;
}

/**
 * mails.fit API client.
 *
 * ```ts
 * const mf = new MailsFit(); // reads MAILSFIT_API_KEY
 * const result = await mf.verify("jane@example.com");
 * ```
 */
export class MailsFit {
  readonly #http: HttpTransport;
  /** Bulk list verification and list monitoring. */
  readonly lists: Lists;
  /** REST hooks (Zapier, Make, …). */
  readonly hooks: Hooks;
  /** Blacklist monitors. */
  readonly monitors: Monitors;
  /** Inbox placement tests. */
  readonly placementTests: PlacementTests;
  /** Public tools, email finder and domain search. */
  readonly tools: Tools;
  /** Queued person lookups. */
  readonly finderTasks: FinderTasks;

  constructor(options: ClientOptions = {}) {
    this.#http = new HttpTransport(options);
    this.lists = new Lists(this.#http);
    this.hooks = new Hooks(this.#http);
    this.monitors = new Monitors(this.#http);
    this.placementTests = new PlacementTests(this.#http);
    this.tools = new Tools(this.#http);
    this.finderTasks = new FinderTasks(this.#http);
  }

  /**
   * Verifies one address and waits for the final result, polling `GET /v1/verify/{id}`
   * while the server answers `pending`. Throws `WaitTimeoutError` when `timeout` passes first.
   */
  async verify(email: string, options: VerifyOptions & WaitOptions = {}): Promise<Verification> {
    const first = await this.verifyNoWait(email, options);
    return pollUntil(
      first,
      () => this.getVerification(first.id),
      (v) => v.state === "done",
      options,
    );
  }

  /** Verifies one address with a single request; the result may be `pending`. */
  async verifyNoWait(email: string, options: VerifyOptions = {}): Promise<Verification> {
    if (!email) throw new MailsFitError("email is required");
    return this.#http.json("POST", "/v1/verify", {
      json: { email, wait: options.wait },
      headers: idempotencyHeader(options.idempotencyKey),
    });
  }

  /** Verifies 1–100 addresses in one request. One result per address, in order. */
  async verifyBatch(
    emails: string[],
    options: VerifyBatchOptions = {},
  ): Promise<BatchVerifyResponse> {
    if (!Array.isArray(emails) || emails.length < 1 || emails.length > 100) {
      throw new MailsFitError("verifyBatch takes between 1 and 100 addresses");
    }
    return this.#http.json("POST", "/v1/verify/batch", {
      json: { emails, wait: options.wait },
      headers: idempotencyHeader(options.idempotencyKey),
    });
  }

  /** Result of an earlier verification (`state` is `pending` while still checking). */
  getVerification(id: number): Promise<Verification> {
    return this.#http.json("GET", `/v1/verify/${encodeURIComponent(String(id))}`);
  }

  /** Current credit balance. */
  credits(): Promise<Credits> {
    return this.#http.json("GET", "/v1/credits");
  }

  /** Company, mail setup and (with `email`) Gravatar data for a domain. One credit. */
  enrich(domain: string, options: { email?: string } = {}): Promise<Enrichment> {
    return this.#http.json("POST", "/v1/enrich", { json: { domain, email: options.email } });
  }
}

/** Alias matching the name used across mails.fit SDKs. */
export { MailsFit as Client };
