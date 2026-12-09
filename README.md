# mails.fit Node.js SDK

Official TypeScript/JavaScript client for the [mails.fit](https://mails.fit) email verification API.

- Zero runtime dependencies (uses the global `fetch`), Node.js 18+
- ESM and CommonJS builds, full TypeScript types
- Typed errors, automatic retries for rate limits and busy responses
- Webhook signature verification

Full API guides: https://mails.fit/docs

## Install

```sh
npm install mailsfit
```

## Quickstart

```ts
import { MailsFit } from "mailsfit"; // or: const { MailsFit } = require("mailsfit");

const mf = new MailsFit(); // reads MAILSFIT_API_KEY, or pass { apiKey: "mf_live_…" }

// Verify one address. Waits for the final result, polling if the check takes long.
const result = await mf.verify("jane@example.com");
console.log(result.status, result.reason, result.score); // "deliverable" "accepted" 95

// Verify up to 100 addresses in one call.
const batch = await mf.verifyBatch(["a@example.com", "b@example.com"]);

// Verify a whole list, wait for it, then download the results as CSV.
const list = await mf.lists.create({ emails: ["a@example.com", "b@example.com"], name: "Leads" });
const finished = await mf.lists.waitUntilDone(list.id);
const csv = await mf.lists.download(finished.id, { filter: ["deliverable"] });

// Or upload a CSV/XLSX file.
import { readFile } from "node:fs/promises";
await mf.lists.upload({ file: await readFile("leads.csv"), filename: "leads.csv" });
```

## Verifying webhooks

mails.fit signs every webhook and REST hook delivery with your signing secret (`whsec_…`):
`X-Mailsfit-Signature: sha256=<hex HMAC-SHA256 of "{X-Mailsfit-Timestamp}.{raw body}">`.
Pass the **raw** request body, not re-serialized JSON:

```ts
import express from "express";
import { verifyWebhookSignature } from "mailsfit";

app.post("/mailsfit", express.raw({ type: "application/json" }), (req, res) => {
  const ok = verifyWebhookSignature(
    req.body, // raw Buffer
    req.get("X-Mailsfit-Signature"),
    process.env.MAILSFIT_WEBHOOK_SECRET!,
    req.get("X-Mailsfit-Timestamp"),
  );
  if (!ok) {
    return res.sendStatus(400);
  }
  const event = JSON.parse(req.body.toString());
  // event.event is "list.completed", "verify.completed", "monitor.changed" or "list.monitor_changed"
  res.sendStatus(200);
});
```

The timestamp is part of the signed data. Deliveries whose timestamp is more than 300 seconds from
now are rejected; pass a fifth argument `toleranceSeconds` to change this (0 disables the check).

## Error handling

Every failure throws a subclass of `MailsFitError`. HTTP errors are `ApiError` subclasses carrying
`status`, `code`, `message`, `requestId` and the parsed `body`:

| Status   | Class                                      |
| -------- | ------------------------------------------ |
| 400, 422 | `ValidationError`                          |
| 401      | `AuthenticationError`                      |
| 402      | `InsufficientCreditsError`                 |
| 403      | `PermissionError`                          |
| 404      | `NotFoundError`                            |
| 429      | `RateLimitError` (`retryAfter` in seconds) |
| other    | `ApiError`                                 |

Network failures and timeouts throw `ApiConnectionError`; polling helpers that run out of time
throw `WaitTimeoutError`.

```ts
import { InsufficientCreditsError, RateLimitError } from "mailsfit";

try {
  await mf.verify("jane@example.com");
} catch (err) {
  if (err instanceof InsufficientCreditsError) console.log("Top up at https://mails.fit");
  else if (err instanceof RateLimitError) console.log(`Retry in ${err.retryAfter}s`);
  else throw err;
}
```

## Configuration

```ts
new MailsFit({
  apiKey: "mf_live_…", // default: process.env.MAILSFIT_API_KEY
  baseUrl: "https://api.mails.fit", // must be https unless allowInsecure: true
  timeout: 30_000, // per request, ms
  maxRetries: 2, // 429 and 503 (honoring Retry-After), and network errors on GET
});
```

Polling helpers (`verify`, `lists.waitUntilDone`, `finderTasks.waitUntilDone`) take
`{ timeout, pollInterval }` in milliseconds (defaults 300 000 and 2 000). When the timeout elapses
they throw `WaitTimeoutError`; its `last` property holds the latest, still unfinished object. Use
`verifyNoWait` to send a single request and get a possibly `pending` result back.

`verify`, `verifyNoWait`, `verifyBatch`, `lists.create` and `lists.upload` send an
`Idempotency-Key` automatically (a random UUID per call, reused by that call's retries), so a
retried request is charged once. Pass `idempotencyKey` to choose your own, e.g. to dedupe across
process restarts.

`lists.upload` holds the file in memory while sending it (the API caps uploads at 50 MB).

## API coverage

| Area               | Methods                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Verify             | `verify`, `verifyNoWait`, `verifyBatch`, `getVerification`, `credits`                                                      |
| Lists              | `lists.create`, `lists.upload`, `lists.list`, `lists.get`, `lists.download`, `lists.downloadStream`, `lists.waitUntilDone` |
| List monitoring    | `lists.monitor.get`, `lists.monitor.set`, `lists.monitor.delete`                                                           |
| REST hooks         | `hooks.subscribe`, `hooks.unsubscribe`, `verifyWebhookSignature`                                                           |
| Blacklist monitors | `monitors.list`, `monitors.create`, `monitors.get`, `monitors.delete`, `monitors.verify`                                   |
| Enrichment         | `enrich`                                                                                                                   |
| Placement tests    | `placementTests.list`, `placementTests.create`, `placementTests.get`, `placementTests.markSent`                            |
| Tools              | `tools.run`, `tools.spamTrapChecker`, `tools.emailFinder`, `tools.domainSearch`, `tools.getRun`                            |
| Finder tasks       | `finderTasks.create`, `finderTasks.get`, `finderTasks.waitUntilDone`                                                       |

Request and response fields keep the API's names (`webhook_url`, `first_name`, …).

## License

MIT © mails.fit
