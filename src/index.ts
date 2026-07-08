export { EmailZeno, default } from './client.js';
export type { EmailZenoOptions, ListJobsParams, GetJobResultsParams } from './client.js';

export {
  EmailZenoError,
  AuthenticationError,
  InsufficientCreditsError,
  PermissionError,
  ValidationError,
  RateLimitError,
  ServiceUnavailableError,
  EmailZenoTimeoutError,
  ConnectionError,
} from './errors.js';

export { isBulkJobTestModeResult, isTerminalJobStatus } from './models.js';
export type {
  VerifyStatus,
  VerifyState,
  QualityBand,
  SignalKey,
  SignalKind,
  VerifySignal,
  VerifyResult,
  VerifyResultWithHelpers,
  BulkJob,
  BulkJobTestModeResult,
  VerifyBulkResponse,
  JobStatusValue,
  JobStatus,
  JobStatusEnvelope,
  JobListResponse,
  JobResultRow,
  JobResultsResponse,
  PaginationMeta,
  PingResult,
  UsagePlan,
  UsageDailyQuota,
  Usage,
  UsageSeriesPoint,
  UsageSeries,
  AutoresponderConnection,
  AutoresponderList,
  AutoresponderPush,
  AutoresponderPushRequest,
} from './models.js';
