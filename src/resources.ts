import { randomUUID } from "node:crypto";
import { MailsFitError, WaitTimeoutError } from "./errors";
import type { HttpTransport } from "./http-transport";
import type {
  BlacklistMonitor,
  EmailFinderParams,
  EmailList,
  FinderTask,
  FinderTaskParams,
  Hook,
  HookEvent,
  ListMonitorState,
  ListsResponse,
  MonitorDetail,
  MonitorsResponse,
  PlacementTest,
  PlacementTestsResponse,
  Queued,
  SpamTrapResult,
  ToolParams,
  ToolResult,
  ToolRun,
  ToolSlug,
} from "./types";

/** Options for the polling helpers (`verify`, `lists.waitUntilDone`, `finderTasks.waitUntilDone`). */
export interface WaitOptions {
  /** Throw `WaitTimeoutError` after this many milliseconds. Default 300 000. */
  timeout?: number;
  /** Delay between polls in milliseconds. Default 2000. */
  pollInterval?: number;
}

/** Polls `fetchOnce` until `isDone` holds; throws `WaitTimeoutError` when the timeout elapses first. */
export async function pollUntil<T>(
  first: T,
  fetchOnce: () => Promise<T>,
  isDone: (value: T) => boolean,
  { timeout = 300_000, pollInterval = 2_000 }: WaitOptions = {},
): Promise<T> {
  const deadline = Date.now() + timeout;
  let value = first;
  while (!isDone(value)) {
    const left = deadline - Date.now();
    if (left <= 0) {
      throw new WaitTimeoutError(`Still not finished after ${timeout} ms`, value);
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollInterval, left)));
    value = await fetchOnce();
  }
  return value;
}

const seg = (id: string | number) => encodeURIComponent(String(id));

/** Options for calls that may charge credits. */
export interface IdempotencyOptions {
  /** Sent as `Idempotency-Key` so retries charge once. Default: a random UUID per call. */
  idempotencyKey?: string;
}

/** Header for one logical call; the same value is reused by every retry of that call. */
export const idempotencyHeader = (key: string | undefined) => ({
  "Idempotency-Key": key ?? randomUUID(),
});

/** Bytes accepted as a list upload. */
export type UploadData = Blob | Uint8Array | ArrayBuffer | string;

export interface CreateListParams {
  emails: string[];
  name?: string;
  /** Called with `list.completed` when the list finishes. */
  webhook_url?: string;
}

export interface UploadListParams {
  /** CSV or XLSX contents (up to 50 MB). */
  file: UploadData;
  /** File name sent with the upload; its extension tells CSV from XLSX. Default `list.csv`. */
  filename?: string;
  name?: string;
  /** Header name or 0-based index of the email column. */
  email_column?: string | number;
  webhook_url?: string;
}

/** Filters for `lists.download`: `all` or a subset of verdicts. */
export type DownloadFilter = "all" | Array<"deliverable" | "risky" | "undeliverable" | "unknown">;

/** `/v1/lists/{id}/monitor`: re-verify a finished list every 7 or 30 days. */
export class ListMonitor {
  constructor(private readonly http: HttpTransport) {}

  /** Monitoring state and run history. */
  get(listId: string): Promise<ListMonitorState> {
    return this.http.json("GET", `/v1/lists/${seg(listId)}/monitor`);
  }

  /** Starts or changes monitoring. */
  set(listId: string, intervalDays: 7 | 30): Promise<{ monitor: Record<string, unknown> }> {
    return this.http.json("PUT", `/v1/lists/${seg(listId)}/monitor`, {
      json: { interval_days: intervalDays },
    });
  }

  /** Stops monitoring. */
  async delete(listId: string): Promise<void> {
    await this.http.raw("DELETE", `/v1/lists/${seg(listId)}/monitor`);
  }
}

/** Bulk list verification. */
export class Lists {
  /** Periodic re-verification of a finished list. */
  readonly monitor: ListMonitor;

  constructor(private readonly http: HttpTransport) {
    this.monitor = new ListMonitor(http);
  }

  /** Uploads addresses as JSON (up to 5 MB; use `upload` for bigger lists). */
  async create(params: CreateListParams, options: IdempotencyOptions = {}): Promise<EmailList> {
    if (!Array.isArray(params.emails) || params.emails.length === 0) {
      throw new MailsFitError("emails must be a non-empty array");
    }
    return this.http.json("POST", "/v1/lists", {
      json: params,
      headers: idempotencyHeader(options.idempotencyKey),
    });
  }

  /**
   * Uploads a CSV or XLSX file as multipart form data. The file is held in memory
   * (the API caps uploads at 50 MB).
   */
  upload(params: UploadListParams, options: IdempotencyOptions = {}): Promise<EmailList> {
    const form = new FormData();
    const blob = params.file instanceof Blob ? params.file : new Blob([params.file as BlobPart]);
    form.append("file", blob, params.filename ?? "list.csv");
    if (params.name !== undefined) form.append("name", params.name);
    if (params.email_column !== undefined) form.append("email_column", String(params.email_column));
    if (params.webhook_url !== undefined) form.append("webhook_url", params.webhook_url);
    return this.http.json("POST", "/v1/lists", {
      form,
      headers: idempotencyHeader(options.idempotencyKey),
    });
  }

  /** Your 100 most recent lists. */
  list(): Promise<ListsResponse> {
    return this.http.json("GET", "/v1/lists");
  }

  /** Progress of one list. */
  get(id: string): Promise<EmailList> {
    return this.http.json("GET", `/v1/lists/${seg(id)}`);
  }

  /** Polls until the list is `done` or `failed`; throws `WaitTimeoutError` on timeout. */
  async waitUntilDone(id: string, options?: WaitOptions): Promise<EmailList> {
    const first = await this.get(id);
    return pollUntil(
      first,
      () => this.get(id),
      (l) => l.status === "done" || l.status === "failed",
      options,
    );
  }

  /** Results as CSV bytes (original columns plus `mf_*` result columns). */
  async download(id: string, options: { filter?: DownloadFilter } = {}): Promise<Uint8Array> {
    const res = await this.downloadResponse(id, options);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Results as a CSV byte stream, for large lists. */
  async downloadStream(
    id: string,
    options: { filter?: DownloadFilter } = {},
  ): Promise<ReadableStream<Uint8Array>> {
    const res = await this.downloadResponse(id, options);
    if (!res.body) throw new MailsFitError("Download response has no body");
    return res.body;
  }

  private downloadResponse(id: string, { filter }: { filter?: DownloadFilter }) {
    return this.http.raw("GET", `/v1/lists/${seg(id)}/download`, {
      query: { filter: Array.isArray(filter) ? filter.join(",") : filter },
      headers: { Accept: "text/csv" },
    });
  }
}

/** REST hooks for Zapier, Make and similar tools. */
export class Hooks {
  constructor(private readonly http: HttpTransport) {}

  /** Subscribes a public https URL to an event. */
  subscribe(targetUrl: string, event: HookEvent): Promise<Hook> {
    return this.http.json("POST", "/v1/hooks", { json: { target_url: targetUrl, event } });
  }

  /** Removes a subscription. */
  async unsubscribe(id: number): Promise<void> {
    await this.http.raw("DELETE", `/v1/hooks/${seg(id)}`);
  }
}

/** Blacklist monitors for IPs and domains. */
export class Monitors {
  constructor(private readonly http: HttpTransport) {}

  list(): Promise<MonitorsResponse> {
    return this.http.json("GET", "/v1/monitors");
  }

  /** Starts monitoring a public IPv4/IPv6 address or domain. */
  create(target: string): Promise<BlacklistMonitor> {
    return this.http.json("POST", "/v1/monitors", { json: { target } });
  }

  /** A monitor and its last 50 checks. */
  get(id: number): Promise<MonitorDetail> {
    return this.http.json("GET", `/v1/monitors/${seg(id)}`);
  }

  async delete(id: number): Promise<void> {
    await this.http.raw("DELETE", `/v1/monitors/${seg(id)}`);
  }

  /** Checks the domain's TXT record (`verify_record`) to prove ownership. */
  verify(id: number): Promise<BlacklistMonitor> {
    return this.http.json("POST", `/v1/monitors/${seg(id)}/verify`);
  }
}

/** Inbox placement tests. */
export class PlacementTests {
  constructor(private readonly http: HttpTransport) {}

  list(): Promise<PlacementTestsResponse> {
    return this.http.json("GET", "/v1/placement-tests");
  }

  /** Starts a test; send your message with `token` to every seed, then call `markSent`. */
  create(): Promise<PlacementTest> {
    return this.http.json("POST", "/v1/placement-tests");
  }

  get(id: number): Promise<PlacementTest> {
    return this.http.json("GET", `/v1/placement-tests/${seg(id)}`);
  }

  /** Confirms the message was sent; starts the 30-minute search window. Idempotent. */
  markSent(id: number): Promise<PlacementTest> {
    return this.http.json("POST", `/v1/placement-tests/${seg(id)}/sent`);
  }
}

/** Public DNS/deliverability tools, the email finder and domain search. */
export class Tools {
  constructor(private readonly http: HttpTransport) {}

  /** Runs a public tool by slug (no API key needed; limited per client IP). */
  run<R = Record<string, unknown>>(slug: ToolSlug, params: ToolParams): Promise<ToolResult<R>> {
    return this.http.json("GET", `/v1/tools/${seg(slug)}`, {
      query: { q: params.q, selector: params.selector },
    });
  }

  /** Spam-trap risk of an address or domain. A risk indicator, never a verdict. */
  spamTrapChecker(q: string): Promise<ToolResult<SpamTrapResult>> {
    return this.http.json("GET", "/v1/tools/spam-trap-checker", { query: { q } });
  }

  /** Finds a person's address; poll the run with `getRun`. Needs `domain` or `company`. */
  async emailFinder(params: EmailFinderParams): Promise<Queued> {
    if (!params.domain && !params.company) {
      throw new MailsFitError("emailFinder needs a domain or a company");
    }
    return this.http.json("POST", "/v1/tools/email-finder", { json: params });
  }

  /** Finds public addresses on a domain; poll the run with `getRun`. */
  domainSearch(domain: string): Promise<Queued> {
    return this.http.json("POST", "/v1/tools/domain-search", { json: { domain } });
  }

  /** A finder or domain-search run and its results. */
  getRun(id: number): Promise<ToolRun> {
    return this.http.json("GET", `/v1/tools/runs/${seg(id)}`);
  }
}

/** Queued person lookups (the browser extension's API). */
export class FinderTasks {
  constructor(private readonly http: HttpTransport) {}

  /** Queues a lookup. Needs `domain` or `company`. */
  async create(params: FinderTaskParams): Promise<Queued> {
    if (!params.domain && !params.company) {
      throw new MailsFitError("finderTasks.create needs a domain or a company");
    }
    return this.http.json("POST", "/v1/finder/tasks", { json: params });
  }

  get(id: number): Promise<FinderTask> {
    return this.http.json("GET", `/v1/finder/tasks/${seg(id)}`);
  }

  /** Polls until the task is `done` or `failed`; throws `WaitTimeoutError` on timeout. */
  async waitUntilDone(id: number, options?: WaitOptions): Promise<FinderTask> {
    const first = await this.get(id);
    return pollUntil(
      first,
      () => this.get(id),
      (t) => t.status === "done" || t.status === "failed",
      options,
    );
  }
}
