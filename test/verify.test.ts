import { describe, expect, it, vi } from 'vitest';
import EmailZeno from '../src/index.js';
import {
  AuthenticationError,
  ConnectionError,
  EmailZenoTimeoutError,
  InsufficientCreditsError,
  PermissionError,
  RateLimitError,
  ServiceUnavailableError,
  ValidationError,
} from '../src/errors.js';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeClient(fetchImpl: typeof fetch, options: Record<string, unknown> = {}) {
  return new EmailZeno('ec_test_EXAMPLE', { fetchImpl, ...options });
}

describe('verify', () => {
  it('returns a decorated VerifyResult on happy path', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, {
        email: 'someone@example.com',
        status: 'valid',
        state: 'deliverable',
        flags: [],
        credit_charged: 1,
      }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    const result = await client.verify('someone@example.com');

    expect(result.status).toBe('valid');
    expect(result.isValid()).toBe(true);
    expect(result.isDeliverable()).toBe(true);
    expect(result.isRisky()).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/v1/verify');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ec_test_EXAMPLE');
  });

  it('parses reduced test-mode fields without error', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, {
        email: 'someone@example.com',
        status: 'valid',
        flags: [],
        smtp_code: 250,
        smtp_message: 'OK',
        mx_host: 'mx.example.com',
        duration_ms: 120,
        test_mode: true,
        credit_charged: 0,
        credit_skip_reason: 'test_mode',
      }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    const result = await client.verify('someone@example.com');

    expect(result.test_mode).toBe(true);
    expect(result.quality_score).toBeUndefined();
    expect(result.signals).toBeUndefined();
    // Emailable-compat aliases absent in test mode — still safe to access.
    expect(result.state).toBeUndefined();
    expect(result.isValid()).toBe(true);
  });

  it('rejects an empty email before making a request', async () => {
    const fetchImpl = vi.fn();
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    await expect(client.verify('')).rejects.toThrow(/non-empty/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  describe('error status mapping', () => {
    const cases: Array<[number, unknown, (err: unknown) => void]> = [
      [401, { message: 'invalid key' }, (err) => expect(err).toBeInstanceOf(AuthenticationError)],
      [
        402,
        { message: 'no credits', required: 5, balance: 0 },
        (err) => {
          expect(err).toBeInstanceOf(InsufficientCreditsError);
          expect((err as InsufficientCreditsError).required).toBe(5);
          expect((err as InsufficientCreditsError).balance).toBe(0);
        },
      ],
      [
        403,
        { message: 'forbidden', code: 'missing_permission' },
        (err) => {
          expect(err).toBeInstanceOf(PermissionError);
          expect((err as PermissionError).code).toBe('missing_permission');
        },
      ],
      [
        422,
        { message: 'invalid', errors: { email: ['not a valid email'] } },
        (err) => {
          expect(err).toBeInstanceOf(ValidationError);
          expect((err as ValidationError).errors.email).toEqual(['not a valid email']);
        },
      ],
      [503, { message: 'engine down' }, (err) => expect(err).toBeInstanceOf(ServiceUnavailableError)],
    ];

    for (const [status, body, assertion] of cases) {
      it(`maps HTTP ${status}`, async () => {
        const fetchImpl = vi.fn(async () => jsonResponse(status, body));
        const client = makeClient(fetchImpl as unknown as typeof fetch);

        try {
          await client.verify('someone@example.com');
          throw new Error('expected verify to throw');
        } catch (err) {
          assertion(err);
        }
      });
    }

    it('maps HTTP 429 with retryAfter', async () => {
      const fetchImpl = vi.fn(async () =>
        jsonResponse(429, { message: 'slow down' }, { 'retry-after': '3' }),
      );
      const client = makeClient(fetchImpl as unknown as typeof fetch);

      try {
        await client.verify('someone@example.com');
        throw new Error('expected verify to throw');
      } catch (err) {
        expect(err).toBeInstanceOf(RateLimitError);
        expect((err as RateLimitError).retryAfter).toBe(3);
      }
    });
  });

  it('does NOT retry verify on 503 (credit-mutating POST)', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(503, { message: 'engine down' }));
    const client = makeClient(fetchImpl as unknown as typeof fetch, { maxRetries: 3 });

    await expect(client.verify('someone@example.com')).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does NOT retry verify on transport timeout (credit-mutating POST)', async () => {
    const fetchImpl = vi.fn(async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    });
    const client = makeClient(fetchImpl as unknown as typeof fetch, { maxRetries: 3, timeout: 10 });

    await expect(client.verify('someone@example.com')).rejects.toBeInstanceOf(EmailZenoTimeoutError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('maps a network failure to ConnectionError', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    await expect(client.verify('someone@example.com')).rejects.toBeInstanceOf(ConnectionError);
  });
});
