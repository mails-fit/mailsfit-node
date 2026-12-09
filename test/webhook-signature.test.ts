import { describe, expect, it } from "vitest";
import { computeWebhookSignature, verifyWebhookSignature } from "../src/index";

// Same input as the server's own signing test (RFC 4231 case 2 key and data, timestamp 0),
// computed independently with Python's hmac module.
const RFC_VECTOR = "sha256=37f471929915ccd2cbbe79feb84ffcff4f2bb25e15fc41c2506687331ae179cc";
const SECRET = "whsec_test";
const BODY = '{"event":"list.completed","list_id":"k3v9q2mx"}';
const VECTOR_TS = 1_700_000_000;
const VECTOR_SIG = "sha256=a0595d40a8a86414b450a15c4204619841fce8d2560255a0af3e2e340818fdbc";

const now = () => Math.floor(Date.now() / 1000);

describe("webhook signatures", () => {
  it("matches the reference vectors", () => {
    expect(computeWebhookSignature("what do ya want for nothing?", 0, "Jefe")).toBe(RFC_VECTOR);
    expect(computeWebhookSignature(BODY, VECTOR_TS, SECRET)).toBe(VECTOR_SIG);
    // An old vector still verifies when the freshness check is disabled.
    expect(verifyWebhookSignature(BODY, VECTOR_SIG, SECRET, String(VECTOR_TS), 0)).toBe(true);
  });

  it("accepts a fresh delivery as string or bytes", () => {
    const ts = now();
    const sig = computeWebhookSignature(BODY, ts, SECRET);
    expect(verifyWebhookSignature(BODY, sig, SECRET, String(ts))).toBe(true);
    expect(verifyWebhookSignature(new TextEncoder().encode(BODY), sig, SECRET, ts)).toBe(true);
  });

  it("rejects tampering, wrong secrets, stale or missing values", () => {
    const ts = now();
    const sig = computeWebhookSignature(BODY, ts, SECRET);
    expect(verifyWebhookSignature(`${BODY} `, sig, SECRET, ts)).toBe(false);
    expect(verifyWebhookSignature(BODY, sig, "whsec_other", ts)).toBe(false);
    expect(verifyWebhookSignature(BODY, sig, SECRET, ts + 1)).toBe(false);
    expect(verifyWebhookSignature(BODY, VECTOR_SIG, SECRET, VECTOR_TS)).toBe(false);
    const stale = ts - 301;
    expect(
      verifyWebhookSignature(BODY, computeWebhookSignature(BODY, stale, SECRET), SECRET, stale),
    ).toBe(false);
    expect(verifyWebhookSignature(BODY, undefined, SECRET, ts)).toBe(false);
    expect(verifyWebhookSignature(BODY, sig, SECRET, undefined)).toBe(false);
    expect(verifyWebhookSignature(BODY, sig, SECRET, "abc")).toBe(false);
    expect(verifyWebhookSignature(BODY, "sha256=00", SECRET, ts)).toBe(false);
    expect(verifyWebhookSignature(BODY, sig, "", ts)).toBe(false);
  });
});
