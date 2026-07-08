/**
 * Response models for the EmailZeno SDK.
 *
 * All interfaces tolerate unknown fields (forward-compat) and mark
 * anything beyond the test-mode reduced shape as optional/nullable so
 * `ec_test_` responses deserialize cleanly. See `sdks/CONTRACT.md` §3, §11.
 */

/** `status` — the verification outcome. */
export type VerifyStatus =
  | 'valid'
  | 'catch_all'
  | 'role_based'
  | 'disposable'
  | 'invalid'
  | 'no_mx'
  | 'bad_syntax'
  | 'unknown'
  | 'greylisted'
  | 'deferred';

/** `state` — Emailable-compatible deliverability bucket. */
export type VerifyState = 'deliverable' | 'undeliverable' | 'risky' | 'unknown';

/** `quality_band` — coarse quality bucket. */
export type QualityBand = 'excellent' | 'good' | 'risky' | 'poor';

/** `signals[].key` vocabulary. */
export type SignalKey =
  | 'syntax'
  | 'disposable'
  | 'role_based'
  | 'mx'
  | 'free_mailbox'
  | 'mailbox'
  | 'catch_all';

/** `signals[].kind` vocabulary. */
export type SignalKind = 'ok' | 'warn' | 'fail';

/** One entry in `VerifyResult.signals[]` — always an array, never a flat object. */
export interface VerifySignal {
  key: SignalKey | string;
  label: string;
  kind: SignalKind | string;
  detail?: string | null;
  [key: string]: unknown;
}

/**
 * Mirrors the single-verify **live-mode** response (both v1 core and
 * Emailable-compat aliases). Test mode (`ec_test_` keys) returns only the
 * reduced core set (`email, status, flags, smtp_code, smtp_message,
 * mx_host, duration_ms, credit_charged, credit_skip_reason`) plus
 * `test_mode: true` — every field beyond that core is optional here.
 */
export interface VerifyResult {
  // --- v1 core ---
  email: string;
  status: VerifyStatus | string;
  flags: string[];
  smtp_code?: number | null;
  smtp_message?: string | null;
  mx_host?: string | null;
  duration_ms?: number | null;
  quality_score?: number | null;
  quality_band?: QualityBand | string | null;
  mx_provider?: string | null;
  is_free_mailbox?: boolean | null;
  signals?: VerifySignal[];
  credit_charged?: number | null;
  credit_skip_reason?: string | null;

  // --- Emailable-compat aliases (additive) ---
  state?: VerifyState | string | null;
  reason?: string | null;
  score?: number | null;
  free?: boolean | null;
  role?: boolean | null;
  disposable?: boolean | null;
  accept_all?: boolean | null;
  mailbox_full?: boolean | null;
  smtp_provider?: string | null;
  did_you_mean?: string | null;
  domain?: string | null;
  user?: string | null;
  mx_record?: string | null;
  duration?: number | null;

  // --- test-mode discriminator ---
  test_mode?: boolean;

  [key: string]: unknown;
}

/**
 * A {@link VerifyResult} decorated with convenience predicates (CONTRACT §6).
 * Returned by `verify()`; result rows from `getJobResults()` are also
 * decorated with the same helpers.
 */
export interface VerifyResultWithHelpers extends VerifyResult {
  /** `state === 'deliverable'` */
  isDeliverable(): boolean;
  /** `state === 'risky'` */
  isRisky(): boolean;
  /** `status === 'valid'` */
  isValid(): boolean;
}

/**
 * `BulkJob` — HTTP 202 submit response (live mode). No `results`.
 * The 202 body hardcodes `status: "queued"`, but the first `getJob` poll
 * may return `pending` (the persisted row status) — both are non-terminal.
 */
export interface BulkJob {
  job_id: number;
  /** String alias of `job_id`. */
  id: string;
  email_count: number;
  status: JobStatusValue | string;
  message?: string | null;
  credits_used?: number | null;
  [key: string]: unknown;
}

/**
 * Inlined completed-bulk shape returned by test-mode keys instead of a
 * `BulkJob` handle: `{ status: "completed", email_count, results, test_mode: true }`.
 * No `job_id`, not a 202.
 */
export interface BulkJobTestModeResult {
  status: 'completed';
  email_count: number;
  /** Decorated with `isDeliverable`/`isRisky`/`isValid` helpers by the client. */
  results: VerifyResultWithHelpers[];
  test_mode: true;
  [key: string]: unknown;
}

/** Either a live 202 job handle or an inlined test-mode completed result. */
export type VerifyBulkResponse = BulkJob | BulkJobTestModeResult;

/** Type guard: true when `verifyBulk` returned the inlined test-mode shape. */
export function isBulkJobTestModeResult(
  response: VerifyBulkResponse,
): response is BulkJobTestModeResult {
  return (response as BulkJobTestModeResult).test_mode === true &&
    Array.isArray((response as BulkJobTestModeResult).results);
}

/** Canonical SDK job status vocabulary. Non-terminal: queued/pending/processing. */
export type JobStatusValue =
  | 'queued'
  | 'pending'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'unknown';

const TERMINAL_STATUSES: ReadonlySet<string> = new Set(['completed', 'failed', 'cancelled']);

/** True when `status` is one of the terminal job states. */
export function isTerminalJobStatus(status: string): boolean {
  return TERMINAL_STATUSES.has(status);
}

/**
 * `getJob(id)` result — server envelopes as `{ job: {...} }`; the client
 * unwraps this so callers receive the inner object directly.
 */
export interface JobStatus {
  id: number | string;
  status: JobStatusValue | string;
  total_emails?: number | null;
  processed_emails?: number | null;
  progress_pct?: number | null;
  summary?: Record<string, unknown> | null;
  queued_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  duration_seconds?: number | null;
  credits_consumed?: number | null;
  error_message?: string | null;
  created_at?: string | null;
  file_upload?: unknown;
  [key: string]: unknown;
}

/** Raw envelope shape returned by `GET /v1/jobs/{id}` before unwrapping. */
export interface JobStatusEnvelope {
  job: JobStatus;
}

/** Paginated list of jobs from `listJobs`. */
export interface JobListResponse {
  data: JobStatus[];
  meta?: PaginationMeta;
  [key: string]: unknown;
}

/** Per-email row from `getJobResults` — same field vocabulary as `VerifyResult`. */
/** Decorated with `isDeliverable`/`isRisky`/`isValid` helpers by the client. */
export type JobResultRow = VerifyResultWithHelpers;

/** Paginated list of job result rows from `getJobResults`. */
export interface JobResultsResponse {
  data: JobResultRow[];
  meta?: PaginationMeta;
  [key: string]: unknown;
}

export interface PaginationMeta {
  current_page?: number;
  per_page?: number;
  total?: number;
  last_page?: number;
  [key: string]: unknown;
}

/** `ping()` response. */
export interface PingResult {
  ok: boolean;
  account_email?: string | null;
  account_name?: string | null;
  credits_balance?: number | null;
  api_key_label?: string | null;
  api_key_is_public?: boolean | null;
  [key: string]: unknown;
}

export interface UsagePlan {
  name: string;
  code: string;
  billing_period?: string | null;
  [key: string]: unknown;
}

export interface UsageDailyQuota {
  limit: number | null;
  used: number;
  remaining: number | null;
  [key: string]: unknown;
}

/** `getUsage()` response. */
export interface Usage {
  credits_balance: number;
  plan?: UsagePlan | null;
  daily_quota?: UsageDailyQuota | null;
  [key: string]: unknown;
}

/** `getUsageSeries()` daily point. */
export interface UsageSeriesPoint {
  date: string;
  verifications?: number;
  pushes?: number;
  [key: string]: unknown;
}

export type UsageSeries = UsageSeriesPoint[];

// --- Autoresponders ---

export interface AutoresponderConnection {
  id: number | string;
  provider?: string;
  name?: string;
  status?: string;
  [key: string]: unknown;
}

export interface AutoresponderList {
  id: number | string;
  name?: string;
  subscriber_count?: number | null;
  [key: string]: unknown;
}

export interface AutoresponderPush {
  id: number | string;
  job_id?: number | string;
  connection_id?: number | string;
  list_id?: number | string;
  status?: string;
  [key: string]: unknown;
}

export interface AutoresponderPushRequest {
  connectionId: number | string;
  listId: number | string;
  filters?: Record<string, unknown> | null;
  tags?: string[] | null;
}
