// Response and request shapes from https://api.mails.fit/v1/openapi.json.
// Field names match the API (snake_case). The API may add fields at any time;
// unknown fields are kept on the returned objects.

export type VerificationStatus = "deliverable" | "risky" | "undeliverable" | "unknown";
export type MxGroup = "google" | "microsoft" | "yahoo" | "mimecast" | "other";

/** Result of one address check. `state` is `pending` until the probe finishes. */
export interface Verification {
  id: number;
  state: "done" | "pending";
  email?: string;
  status?: VerificationStatus;
  reason?: string;
  score?: number;
  suggestion?: string | null;
  did_you_mean?: string | null;
  disposable?: boolean;
  free?: boolean;
  role?: boolean;
  catch_all?: boolean | null;
  mx_found?: boolean | null;
  mx_group?: MxGroup;
  smtp_provider?: MxGroup;
  mx_host?: string | null;
  smtp_code?: number | null;
  spam_trap_risk?: string[];
}

/** A batch item that was refused and not charged. */
export interface BatchItemError {
  email: string;
  error: { code?: string; message?: string };
}

export interface BatchVerifyResponse {
  results: Array<Verification | BatchItemError>;
  /** Items still checking; poll them with `getVerification`. */
  pending: number;
}

export interface Credits {
  balance: number;
}

export type ListStatus = "ingesting" | "processing" | "paused" | "done" | "failed";

export interface Progress {
  pending?: number;
  queued?: number;
  deliverable?: number;
  risky?: number;
  undeliverable?: number;
  unknown?: number;
}

export interface ListSummary {
  id: string;
  name?: string;
  status: ListStatus;
  rows?: number;
  unique_emails?: number;
  created_at?: string;
  finished_at?: string | null;
}

export interface EmailList extends ListSummary {
  pause_reason?: string | null;
  error?: string | null;
  progress?: Progress;
  eta_seconds?: number | null;
}

export interface ListsResponse {
  lists: ListSummary[];
}

export interface ListMonitorRun {
  id: number;
  checked?: number;
  reused?: number;
  probed?: number;
  changed?: number;
  newly_undeliverable?: number;
  unpaid?: number;
  status?: "running" | "done" | "skipped";
  note?: string | null;
  started_at?: string;
  finished_at?: string | null;
}

export interface ListMonitorState {
  monitor: Record<string, unknown> | null;
  runs: ListMonitorRun[];
}

export type HookEvent =
  | "list.completed"
  | "verify.completed"
  | "list.monitor_changed"
  | "monitor.changed";

export interface Hook {
  id: number;
  event: HookEvent;
  target_url: string;
}

export interface Listing {
  zone?: string;
  subject?: string;
  delist?: string | null;
}

export interface BlacklistMonitor {
  id: number;
  kind?: "ip" | "domain";
  target?: string;
  listed?: Listing[];
  last_checked_at?: string | null;
  next_check_at?: string;
  created_at?: string;
  verified?: boolean;
  verify_record?: string | null;
}

export interface MonitorsResponse {
  data: BlacklistMonitor[];
  limit?: number;
  interval_hours?: number;
}

export interface MonitorCheck {
  checked_at?: string;
  listed?: string[];
  added?: string[];
  removed?: string[];
  unanswered?: number;
}

export interface MonitorDetail {
  monitor: BlacklistMonitor;
  checks: MonitorCheck[];
}

export interface Enrichment {
  domain: string;
  website?: string | null;
  website_error?: string | null;
  /** Untrusted text from the crawled site: HTML-escape before rendering. */
  company?: {
    name?: string | null;
    description?: string | null;
    logo?: string | null;
    favicon?: string | null;
    socials?: Array<[string, string]>;
  };
  mail?: {
    mx_hosts?: string[];
    provider?: string | null;
    spf?: "ok" | "warning" | "error" | "missing";
    dmarc?: string;
    dkim_selectors?: string[];
  };
  free_provider?: boolean;
  disposable?: boolean;
  fetched_at?: string;
  cached?: boolean;
  gravatar?: { email?: string; exists?: boolean | null; url?: string | null } | null;
  charged?: boolean;
}

export interface PlacementSeed {
  name?: string;
  provider?: string;
  address?: string;
  folder?: "inbox" | "promotions" | "updates" | "spam" | "missing" | "error" | null;
  spf?: string | null;
  dkim?: string | null;
  dmarc?: string | null;
  found_at?: string | null;
}

export interface PlacementTest {
  id: number;
  token?: string;
  status?: "waiting" | "done";
  score?: number | null;
  created_at?: string;
  expires_at?: string;
  seeds?: PlacementSeed[];
  sent_at?: string | null;
}

export interface PlacementTestsResponse {
  data: PlacementTest[];
}

export type ToolSlug =
  | "mx-lookup"
  | "dns-lookup"
  | "spf-checker"
  | "dkim-checker"
  | "dmarc-checker"
  | "blacklist-checker"
  | "spam-trap-checker";

export interface ToolParams {
  /** Domain, address or IP. */
  q: string;
  /** DKIM selector (dkim-checker only). */
  selector?: string;
}

export interface ToolResult<R = Record<string, unknown>> {
  tool: string;
  result: R;
}

export interface SpamTrapResult {
  risk?: "none" | "low" | "medium" | "high";
  signals?: Array<{ code?: string; risk?: string; detail?: string }>;
  registered?: string | null;
  registered_days?: number | null;
  ns?: string[];
  mx?: string[];
}

/** Returned by endpoints that queue work: poll `status_url` (or the matching getter). */
export interface Queued {
  id: number;
  status_url: string;
}

export interface EmailFinderParams {
  first_name: string;
  last_name: string;
  /** Domain to search; or send `company` and the run looks the domain up. */
  domain?: string;
  company?: string;
}

/** A finder or domain-search run. The shape depends on the tool. */
export type ToolRun = Record<string, unknown>;

export interface FinderTaskParams {
  first_name: string;
  last_name: string;
  company?: string;
  domain?: string;
  title?: string;
  /** https URL where the person was seen, at most 512 characters. */
  source_url?: string;
}

export interface FinderTaskResult {
  email?: string;
  status?: string;
  score?: number;
  source?: "pattern" | "search" | "github" | "site" | "extension";
  source_url?: string | null;
}

export interface FinderTask {
  id: number;
  status: "queued" | "running" | "done" | "failed";
  domain?: string | null;
  error?: string | null;
  results: FinderTaskResult[];
}
