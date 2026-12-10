<p align="center">
  <a href="https://mails.fit"><img src="https://raw.githubusercontent.com/mails-fit/mailsfit-node/main/assets/logo.png" width="96" height="96" alt="mails.fit logo"></a>
</p>

# mails.fit Node.js SDK – Email Verification API client

[![npm version](https://img.shields.io/npm/v/mailsfit)](https://www.npmjs.com/package/mailsfit)
[![npm downloads](https://img.shields.io/npm/dm/mailsfit)](https://www.npmjs.com/package/mailsfit)
[![Node.js version](https://img.shields.io/node/v/mailsfit)](https://www.npmjs.com/package/mailsfit)
[![CI](https://github.com/mails-fit/mailsfit-node/actions/workflows/ci.yml/badge.svg)](https://github.com/mails-fit/mailsfit-node/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/mails-fit/mailsfit-node/blob/main/LICENSE)

The official Node.js client for the [mails.fit](https://mails.fit) email verification API. Verify
email addresses in real time or clean whole email lists in bulk: every address gets an SMTP
mailbox check plus catch-all, disposable, role-account and typo detection. The same client finds
email addresses with the email finder and domain search, runs DNS, SPF, DKIM, DMARC and blacklist
checks, watches your IPs and domains on blocklists, runs inbox placement tests, and verifies signed
webhooks. mails.fit also runs an MCP server, so AI assistants can verify email addresses too.

Zero runtime dependencies (global `fetch`), Node.js 18+, ESM and CommonJS builds, full TypeScript
types, typed errors and automatic retries.

## Why mails.fit

- **Clear verdicts.** Each address comes back `deliverable`, `risky`, `undeliverable` or `unknown`,
  with a reason, a 0–100 score, disposable / role / free / catch-all flags and a typo suggestion.
  See what is checked on [mails.fit](https://mails.fit).
- **Bulk email list cleaning.** Send addresses or upload a CSV/XLSX file, get a webhook when the
  list is done, download only the rows you want, and re-verify the list every 7 or 30 days.
- **Find and check, not just verify.** Email finder, domain search, domain enrichment, DNS / SPF /
  DKIM / DMARC / blacklist / spam-trap tools, blacklist monitors and inbox placement tests share
  one API key.
- **Start free.** Every account starts with 100 free credits, no credit card needed; pack credits
  never expire. See [pricing](https://mails.fit/pricing).
- **Documented API.** Guides at [mails.fit/docs](https://mails.fit/docs) and the full REST
  reference at [mails.fit/docs/api](https://mails.fit/docs/api).

## Install

```sh
npm install mailsfit
```

Create an API key in the [mails.fit dashboard](https://mails.fit) and export it as
`MAILSFIT_API_KEY`.

## Quickstart

```ts
import { MailsFit } from "mailsfit"; // or: const { MailsFit } = require("mailsfit");

const mf = new MailsFit(); // reads MAILSFIT_API_KEY, or pass { apiKey: "mf_live_…" }

const result = await mf.verify("jane@example.com");
console.log(result.status, result.reason, result.score); // "deliverable" "accepted" 95
```

## Features

### Verify email addresses

`verify` waits for the final result, polling if the SMTP check takes a while. `verifyBatch` checks
up to 100 addresses in one call.

```ts
const r = await mf.verify("jane@gmial.com");
if (r.suggestion) console.log(`Did you mean ${r.suggestion}?`);
console.log(r.disposable, r.role, r.free, r.catch_all);

const batch = await mf.verifyBatch(["a@example.com", "b@example.com"]);
console.log(await mf.credits()); // remaining credit balance
```

### Bulk email list cleaning

Create a list from addresses or upload a CSV/XLSX file, wait for it, then download the results as
CSV, filtered to the rows you want.

```ts
import { readFile } from "node:fs/promises";

const list = await mf.lists.create({ emails: ["a@example.com", "b@example.com"], name: "Leads" });
// or: await mf.lists.upload({ file: await readFile("leads.csv"), filename: "leads.csv" });
const finished = await mf.lists.waitUntilDone(list.id);
const csv = await mf.lists.download(finished.id, { filter: ["deliverable"] });

// Re-verify the list every 30 days and get "list.monitor_changed" events.
await mf.lists.monitor.set(finished.id, 30);
```

Use `lists.downloadStream` to stream large result files instead of loading them into memory.

### Email finder

Find a person's work address from their name and a domain (or a company name). The run is queued;
poll it with `tools.getRun`, or use finder tasks with a wait helper.

```ts
const run = await mf.tools.emailFinder({
  first_name: "Jane",
  last_name: "Doe",
  domain: "example.com",
});
const found = await mf.tools.getRun(run.id);

const task = await mf.finderTasks.create({
  first_name: "Jane",
  last_name: "Doe",
  company: "Example Inc",
});
const done = await mf.finderTasks.waitUntilDone(task.id);
console.log(done.results); // [{ email, status, score, source }, …]
```

### Domain search

```ts
const search = await mf.tools.domainSearch("example.com");
const addresses = await mf.tools.getRun(search.id);
```

### DNS, SPF, DKIM, DMARC and blacklist checks

Seven public tools need no API key and use no credits (they are rate-limited per client IP):
`mx-lookup`, `dns-lookup`, `spf-checker`, `dkim-checker`, `dmarc-checker`, `blacklist-checker`
and `spam-trap-checker`.

```ts
const spf = await mf.tools.run("spf-checker", { q: "example.com" });
const dkim = await mf.tools.run("dkim-checker", { q: "example.com", selector: "google" });
const listed = await mf.tools.run("blacklist-checker", { q: "203.0.113.7" });
const trap = await mf.tools.spamTrapChecker("info@example.com");
console.log(spf.result, trap.result.risk);
```

### Webhooks and signature verification

Subscribe a URL to an event (`list.completed`, `verify.completed`, `monitor.changed`,
`list.monitor_changed`):

```ts
const hook = await mf.hooks.subscribe("https://example.com/hooks/mailsfit", "list.completed");
```

mails.fit signs every webhook and REST hook delivery with your signing secret (`whsec_…`):
`X-Mailsfit-Signature: sha256=<hex HMAC-SHA256 of "{X-Mailsfit-Timestamp}.{raw body}">`.
Pass the **raw** request body, not re-serialized JSON:

```ts
import express from "express";
import { verifyWebhookSignature } from "mailsfit";

app.post("/hooks/mailsfit", express.raw({ type: "application/json" }), (req, res) => {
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
  res.sendStatus(200);
});
```

The timestamp is part of the signed data. Deliveries whose timestamp is more than 300 seconds from
now are rejected; pass a fifth argument `toleranceSeconds` to change this (0 disables the check).

### Blacklist monitors

Watch an IP or domain on public blocklists and get `monitor.changed` events when it is listed or
delisted.

```ts
const monitor = await mf.monitors.create("example.com");
const { checks } = await mf.monitors.get(monitor.id); // last 50 checks
await mf.monitors.verify(monitor.id); // prove domain ownership via the TXT record in verify_record
```

### Inbox placement tests

See whether your message lands in the inbox, a tab or spam at the major mailbox providers.

```ts
const test = await mf.placementTests.create();
// Send your message to every address in test.seeds with test.token in the subject or body, then:
await mf.placementTests.markSent(test.id);
const report = await mf.placementTests.get(test.id); // status "done", score and per-seed folder
```

### Domain enrichment

```ts
const info = await mf.enrich("example.com"); // company, website and mail setup of a domain
```

## Errors, retries and idempotency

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
throw `WaitTimeoutError` (its `last` property holds the latest, still unfinished object).

```ts
import { InsufficientCreditsError, RateLimitError } from "mailsfit";

try {
  await mf.verify("jane@example.com");
} catch (err) {
  if (err instanceof InsufficientCreditsError) console.log("Top up at https://mails.fit/pricing");
  else if (err instanceof RateLimitError) console.log(`Retry in ${err.retryAfter}s`);
  else throw err;
}
```

429 and 503 responses are retried with exponential backoff and jitter, honoring `Retry-After`;
network errors are retried for GET requests. `verify`, `verifyNoWait`, `verifyBatch`,
`lists.create` and `lists.upload` send an `Idempotency-Key` automatically (a random UUID per call,
reused by that call's retries), so a retried request is charged once. Pass `idempotencyKey` to
choose your own, e.g. to dedupe across process restarts.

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
`{ timeout, pollInterval }` in milliseconds (defaults 300 000 and 2 000). Use `verifyNoWait` to send
a single request and get a possibly `pending` result back. `lists.upload` holds the file in memory
while sending it (the API caps uploads at 50 MB).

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

## Use mails.fit from AI assistants (MCP)

mails.fit runs a hosted MCP server at `https://mcp.mails.fit/mcp`. Connect Claude, Cursor or any
other MCP client with your API key and the assistant can verify an address or a whole list, check a
domain's DNS and blacklist status, and find email addresses. Setup:
[mails.fit/docs/mcp](https://mails.fit/docs/mcp).

## Other SDKs

| Language | Package                                                                                   | Repository                                                                |
| -------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Node.js  | [`mailsfit`](https://www.npmjs.com/package/mailsfit)                                      | [mails-fit/mailsfit-node](https://github.com/mails-fit/mailsfit-node)     |
| Python   | [`mailsfit`](https://pypi.org/project/mailsfit/)                                          | [mails-fit/mailsfit-python](https://github.com/mails-fit/mailsfit-python) |
| Go       | [`github.com/mails-fit/mailsfit-go`](https://pkg.go.dev/github.com/mails-fit/mailsfit-go) | [mails-fit/mailsfit-go](https://github.com/mails-fit/mailsfit-go)         |
| Java     | [`fit.mails:mailsfit`](https://central.sonatype.com/artifact/fit.mails/mailsfit)          | [mails-fit/mailsfit-java](https://github.com/mails-fit/mailsfit-java)     |
| .NET     | [`MailsFit`](https://www.nuget.org/packages/MailsFit)                                     | [mails-fit/mailsfit-dotnet](https://github.com/mails-fit/mailsfit-dotnet) |
| PHP      | [`mailsfit/mailsfit`](https://packagist.org/packages/mailsfit/mailsfit)                   | [mails-fit/mailsfit-php](https://github.com/mails-fit/mailsfit-php)       |
| Ruby     | [`mailsfit`](https://rubygems.org/gems/mailsfit)                                          | [mails-fit/mailsfit-ruby](https://github.com/mails-fit/mailsfit-ruby)     |
| Rust     | [`mailsfit`](https://crates.io/crates/mailsfit)                                           | [mails-fit/mailsfit-rust](https://github.com/mails-fit/mailsfit-rust)     |
| Swift    | [`MailsFit`](https://swiftpackageindex.com/mails-fit/mailsfit-swift)                      | [mails-fit/mailsfit-swift](https://github.com/mails-fit/mailsfit-swift)   |
| Dart     | [`mailsfit`](https://pub.dev/packages/mailsfit)                                           | [mails-fit/mailsfit-dart](https://github.com/mails-fit/mailsfit-dart)     |

## Support

- Documentation: [mails.fit/docs](https://mails.fit/docs) · API reference: [mails.fit/docs/api](https://mails.fit/docs/api)
- Email: [support@mails.fit](mailto:support@mails.fit)
- Service status: [status.mails.fit](https://status.mails.fit)
- Bugs and feature requests: [GitHub issues](https://github.com/mails-fit/mailsfit-node/issues)

## License

MIT © mails.fit. See [LICENSE](https://github.com/mails-fit/mailsfit-node/blob/main/LICENSE).
