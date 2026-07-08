import { describe, expect, it, vi } from 'vitest';
import EmailZeno, { isBulkJobTestModeResult } from '../src/index.js';
import { ServiceUnavailableError } from '../src/errors.js';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeClient(fetchImpl: typeof fetch, options: Record<string, unknown> = {}) {
  return new EmailZeno('ec_test_EXAMPLE', { fetchImpl, ...options });
}

describe('verifyBulk', () => {
  it('splits a CSV string into an array before sending', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(202, { job_id: 1, id: '1', email_count: 2, status: 'queued' }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    await client.verifyBulk('a@example.com\nb@example.com,c@example.com');

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.emails).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
  });

  it('accepts an array directly', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(202, { job_id: 1, id: '1', email_count: 2, status: 'queued' }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    const result = await client.verifyBulk(['a@example.com', 'b@example.com']);
    expect('job_id' in result && result.job_id).toBe(1);
  });

  it('rejects empty email lists client-side', async () => {
    const fetchImpl = vi.fn();
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    await expect(client.verifyBulk([])).rejects.toThrow(/must not be empty/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects more than 100000 emails client-side', async () => {
    const fetchImpl = vi.fn();
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const emails = Array.from({ length: 100_001 }, (_, i) => `user${i}@example.com`);

    await expect(client.verifyBulk(emails)).rejects.toThrow(/100000/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('parses the test-mode inlined result shape', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, {
        status: 'completed',
        email_count: 1,
        results: [{ email: 'a@example.com', status: 'valid', flags: [], test_mode: true }],
        test_mode: true,
      }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    const result = await client.verifyBulk(['a@example.com']);

    expect(isBulkJobTestModeResult(result)).toBe(true);
    if (isBulkJobTestModeResult(result)) {
      expect(result.results[0]?.isValid()).toBe(true);
    }
  });

  it('does NOT retry verifyBulk on 503 (credit-mutating POST)', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(503, { message: 'engine down' }));
    const client = makeClient(fetchImpl as unknown as typeof fetch, { maxRetries: 3 });

    await expect(client.verifyBulk(['a@example.com'])).rejects.toBeInstanceOf(ServiceUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('getJob / listJobs / getJobResults', () => {
  it('unwraps the { job: {...} } envelope', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, { job: { id: 42, status: 'processing', total_emails: 10, processed_emails: 3 } }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    const job = await client.getJob(42);
    expect(job.id).toBe(42);
    expect(job.status).toBe('processing');
  });

  it('retries getJob on a transient 503 up to maxRetries', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls < 3) return jsonResponse(503, { message: 'engine down' });
      return jsonResponse(200, { job: { id: 1, status: 'completed' } });
    });
    const client = makeClient(fetchImpl as unknown as typeof fetch, { maxRetries: 3 });

    const job = await client.getJob(1);
    expect(job.status).toBe('completed');
    expect(calls).toBe(3);
  });

  it('decorates getJobResults rows with helpers', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, {
        data: [{ email: 'a@example.com', status: 'valid', state: 'deliverable', flags: [] }],
        meta: { current_page: 1, total: 1 },
      }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    const page = await client.getJobResults(1);
    expect(page.data[0]?.isDeliverable()).toBe(true);
  });
});

describe('exportJobResults', () => {
  it('returns the raw CSV body as a string', async () => {
    const csv = 'email,status\na@example.com,valid\n';
    const fetchImpl = vi.fn(
      async () =>
        new Response(csv, { status: 200, headers: { 'content-type': 'text/csv' } }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    const body = await client.exportJobResults(1);
    expect(body).toBe(csv);
  });
});
