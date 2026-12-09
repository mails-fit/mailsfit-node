# Changelog

## 0.1.0 - 2026-12-10

- First release: client for every public mails.fit API operation (verify, batch verify, lists and
  list monitoring, REST hooks, blacklist monitors, enrich, placement tests, tools, finder tasks).
- Polling helpers: `verify`, `lists.waitUntilDone`, `finderTasks.waitUntilDone`; they throw
  `WaitTimeoutError` when the timeout elapses.
- Automatic `Idempotency-Key` on verify, batch verify and list creation, reused across retries.
- Typed errors, retries for 429/503 (honoring `Retry-After`) and GET network errors.
- `verifyWebhookSignature` for signed webhook and REST hook deliveries.
- ESM and CommonJS builds with TypeScript types; no runtime dependencies.
