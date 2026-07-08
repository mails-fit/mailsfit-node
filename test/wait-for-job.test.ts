import { describe, expect, it, vi } from 'vitest';
import EmailZeno from '../src/index.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeClient(fetchImpl: typeof fetch, options: Record<string, unknown> = {}) {
  return new EmailZeno('ec_test_EXAMPLE', { fetchImpl, ...options });
}

describe('waitForJob', () => {
  it('resolves when the job reaches completed', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      const status = calls < 3 ? 'processing' : 'completed';
      return jsonResponse(200, { job: { id: 1, status } });
    });
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    const job = await client.waitForJob(1, { pollInterval: 5, timeout: 5000 });
    expect(job.status).toBe('completed');
    expect(calls).toBe(3);
  });

  it('throws when the job reaches failed', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, { job: { id: 1, status: 'failed', error_message: 'boom' } }),
    );
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    await expect(client.waitForJob(1, { pollInterval: 5, timeout: 5000 })).rejects.toThrow(/failed/);
  });

  it('throws when the job reaches cancelled', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { job: { id: 1, status: 'cancelled' } }));
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    await expect(client.waitForJob(1, { pollInterval: 5, timeout: 5000 })).rejects.toThrow(/cancelled/);
  });

  it('honors the mandatory timeout instead of polling forever', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { job: { id: 1, status: 'processing' } }));
    const client = makeClient(fetchImpl as unknown as typeof fetch);

    await expect(client.waitForJob(1, { pollInterval: 10, timeout: 35 })).rejects.toThrow(/Timed out/);
    // Bounded poll count: never an infinite loop for a job stuck non-terminal.
    expect(fetchImpl.mock.calls.length).toBeLessThan(10);
  });
});
