import { describe, expect, it, vi } from 'vitest';
import EmailZeno from '../src/index.js';
import { EmailZenoError } from '../src/errors.js';

describe('client construction', () => {
  it('requires an apiKey', () => {
    expect(() => new EmailZeno('')).toThrow(EmailZenoError);
  });

  it('rejects a non-https baseUrl by default', () => {
    expect(
      () => new EmailZeno('ec_test_EXAMPLE', { baseUrl: 'http://app.emailzeno.com/api' }),
    ).toThrow(/https/);
  });

  it('allows a non-https baseUrl when allowInsecure is set', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const client = new EmailZeno('ec_test_EXAMPLE', {
      baseUrl: 'http://localhost:8000/api',
      allowInsecure: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await client.ping();
    expect(result.ok).toBe(true);
  });

  it('sends the Bearer auth header on every request', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ credits_balance: 100 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const client = new EmailZeno('ec_test_EXAMPLE', { fetchImpl: fetchImpl as unknown as typeof fetch });

    await client.getUsage();

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ec_test_EXAMPLE');
  });
});
