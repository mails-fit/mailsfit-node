# EmailZeno Node SDK

Official Node/TypeScript client for the [EmailZeno](https://emailzeno.com) real-time SMTP email verification API.
Every probe uses `EHLO → MAIL FROM → RCPT TO → QUIT` — no `DATA` is ever sent, so your sender reputation stays clean.

Ships dual ESM + CJS with bundled `.d.ts` types, zero runtime dependencies (uses native `fetch`), Node >= 18.

## Install

```
npm install emailzeno
```

## Quickstart

```ts
import EmailZeno from 'emailzeno';

const client = new EmailZeno('ec_live_your_api_key');

const result = await client.verify('someone@example.com');
console.log(result.status, result.quality_score, result.isDeliverable());
```

`result` exposes both EmailZeno fields (`status`, `quality_score`, `signals`, …) and Emailable-compatible
aliases (`state`, `reason`, `score`, …). Use `result.isDeliverable()` / `isRisky()` / `isValid()` for quick booleans.

## Bulk verification

Bulk is asynchronous: submit returns a **job handle** (not results). Poll for results.

```ts
const job = await client.verifyBulk(['a@example.com', 'b@example.com']);
// or: await client.verifyBulk('a@example.com\nb@example.com'); // CSV string, split SDK-side

if ('job_id' in job) {
  // live mode: async job handle
  const finished = await client.waitForJob(job.job_id, { timeout: 300_000 });
  const page1 = await client.getJobResults(finished.id, { page: 1, perPage: 50 });
  console.log(page1.data);
} else {
  // test mode (ec_test_ keys): results are inlined, no job_id
  console.log(job.results);
}
```

`emails` accepts an array (≤100,000 entries) or a CSV string that the SDK splits before sending — the
server rejects a raw CSV string with a 422.

## Error handling

```ts
import {
  EmailZenoError,
  AuthenticationError,
  InsufficientCreditsError,
  PermissionError,
  ValidationError,
  RateLimitError,
  ServiceUnavailableError,
} from 'emailzeno';

try {
  await client.verify('someone@example.com');
} catch (err) {
  if (err instanceof InsufficientCreditsError) {
    console.error('out of credits', err.required, err.balance);
  } else if (err instanceof RateLimitError) {
    console.error('rate limited, retry after', err.retryAfter, 's');
  } else if (err instanceof EmailZenoError) {
    console.error(err.status, err.code, err.message);
  } else {
    throw err;
  }
}
```

Exceptions: `AuthenticationError` (401), `InsufficientCreditsError` (402), `PermissionError` (403),
`ValidationError` (422, exposes `errors`), `RateLimitError` (429, exposes `retryAfter`),
`ServiceUnavailableError` (503/504), `EmailZenoTimeoutError`, `ConnectionError` — all extend `EmailZenoError`.

> **Retry note:** the SDK auto-retries only idempotent GETs (`429`/`503`/`5xx`, honoring `Retry-After`,
> up to `maxRetries`). `verify` / `verifyBulk` / `autoresponders.pushJob` are **never** auto-retried — they
> charge credits or write to third parties, so a blind retry after a timeout could double-charge or
> duplicate work. Handle their failures yourself.

## Configuration

```ts
const client = new EmailZeno('ec_live_your_api_key', {
  baseUrl: 'https://app.emailzeno.com/api', // must be https unless allowInsecure
  timeout: 15_000,      // ms, per-request
  bulkTimeout: 60_000,  // ms, for verifyBulk submit
  maxRetries: 2,        // GET-only auto-retry attempts
  userAgent: 'my-app/1.0',
  allowInsecure: false, // set true only for local http:// testing
});
```

## Autoresponders (permission-gated)

Requires an OAuth-connected ESP and the `autoresponders.view` / `autoresponders.push` permissions on the key.

```ts
const connections = await client.autoresponders.listConnections();
const lists = await client.autoresponders.listLists(connections[0].id);
const push = await client.autoresponders.pushJob(job.job_id, {
  connectionId: connections[0].id,
  listId: lists[0].id,
});
const status = await client.autoresponders.getPush(push.id);
```

`pushJob` is credit/ESP-write-mutating and is never auto-retried.

## Migrating from Emailable

Change the base URL to `https://app.emailzeno.com/api` and use an `ec_live_` key. The response includes
Emailable-style `state` / `reason` / `score` fields, so most code needs no other change.

## Get an API key

Sign up at [emailzeno.com](https://emailzeno.com) → **API & Usage**. Keys are prefixed `ec_live_`
(production) or `ec_test_` (test mode — synthetic results, no credits used, reduced response fields).

## Links

- API docs: https://emailzeno.com/docs
- All SDKs: https://emailzeno.com/docs/sdks
- OpenAPI spec: https://emailzeno.com/openapi.yaml

## License

MIT — see [LICENSE](./LICENSE).
