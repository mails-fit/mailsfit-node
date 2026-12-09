import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Computes the `X-Mailsfit-Signature` value: `sha256=` + hex HMAC-SHA256 of
 * `"{timestamp}.{body}"` keyed with the signing secret.
 */
export function computeWebhookSignature(
  payload: string | Uint8Array,
  timestamp: number | string,
  secret: string,
): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.`).update(payload).digest("hex")}`;
}

/**
 * Checks that a webhook or REST hook delivery came from mails.fit.
 *
 * @param payload The raw request body exactly as received (not re-serialized JSON).
 * @param signature The `X-Mailsfit-Signature` header (`sha256=<hex>`).
 * @param secret Your signing secret (`whsec_…`).
 * @param timestamp The `X-Mailsfit-Timestamp` header (unix seconds); it is part of the signature.
 * @param toleranceSeconds Reject timestamps further than this from now. Default 300; 0 disables.
 * @returns `true` when the signature matches and the timestamp is fresh, else `false`.
 */
export function verifyWebhookSignature(
  payload: string | Uint8Array,
  signature: string | null | undefined,
  secret: string,
  timestamp: string | number | null | undefined,
  toleranceSeconds = 300,
): boolean {
  const ts = timestamp === null || timestamp === undefined ? "" : String(timestamp).trim();
  if (!signature || !secret || !/^\d+$/.test(ts)) return false;
  if (toleranceSeconds > 0 && Math.abs(Date.now() / 1000 - Number(ts)) > toleranceSeconds) {
    return false;
  }
  const expected = Buffer.from(computeWebhookSignature(payload, ts, secret));
  const given = Buffer.from(signature.trim());
  return given.length === expected.length && timingSafeEqual(given, expected);
}
