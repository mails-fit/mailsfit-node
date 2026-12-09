import { inspect } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ApiConnectionError,
  ApiError,
  AuthenticationError,
  Client,
  InsufficientCreditsError,
  MailsFit,
  MailsFitError,
  NotFoundError,
  PermissionError,
  RateLimitError,
  ValidationError,
  VERSION,
  WaitTimeoutError,
} from "../src/index";
import { MockServer } from "./mock-server";

const server = new MockServer();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY = "mf_live_secret_test_key";
let mf: MailsFit;

beforeAll(async () => {
  await server.start();
});
afterAll(async () => {
  await server.stop();
});
afterEach(() => {
  server.reset();
  vi.unstubAllEnvs();
});

function client(extra: Partial<ConstructorParameters<typeof MailsFit>[0]> = {}) {
  mf = new MailsFit({ apiKey: KEY, baseUrl: server.url, allowInsecure: true, ...extra });
  return mf;
}

const done = { id: 7, state: "done", email: "jane@example.com", status: "deliverable", score: 95 };

describe("configuration", () => {
  it("refuses a plain http baseUrl without allowInsecure", () => {
    expect(() => new MailsFit({ apiKey: KEY, baseUrl: "http://api.mails.fit" })).toThrow(
      MailsFitError,
    );
    expect(() => new MailsFit({ apiKey: KEY, baseUrl: "not a url" })).toThrow(MailsFitError);
    expect(() => new MailsFit({ apiKey: KEY })).not.toThrow();
  });

  it("reads the key from MAILSFIT_API_KEY and sends auth + user agent", async () => {
    vi.stubEnv("MAILSFIT_API_KEY", "mf_live_from_env");
    server.on("GET /v1/credits", () => ({ json: { balance: 42 } }));
    const c = new Client({ baseUrl: server.url, allowInsecure: true });
    expect(await c.credits()).toEqual({ balance: 42 });
    const req = server.requests[0];
    expect(req?.headers.authorization).toBe("Bearer mf_live_from_env");
    expect(req?.headers["user-agent"]).toBe(`mailsfit-node/${VERSION}`);
  });

  it("never exposes the key when the client is inspected or serialized", () => {
    const c = client();
    expect(inspect(c, { depth: 10 })).not.toContain(KEY);
    expect(JSON.stringify(c)).not.toContain(KEY);
  });
});

describe("verify", () => {
  it("polls a pending verification until it is done", async () => {
    server
      .on("POST /v1/verify", () => ({ status: 202, json: { id: 7, state: "pending" } }))
      .on(
        "GET /v1/verify/7",
        () => ({ status: 202, json: { id: 7, state: "pending" } }),
        () => ({ json: done }),
      );
    const result = await client().verify("jane@example.com", {
      wait: 5,
      idempotencyKey: "k1",
      pollInterval: 5,
    });
    expect(result).toEqual(done);
    const post = server.requests[0];
    expect(JSON.parse(post?.body.toString() ?? "")).toEqual({ email: "jane@example.com", wait: 5 });
    expect(post?.headers["idempotency-key"]).toBe("k1");
    expect(server.requests.filter((r) => r.path === "/v1/verify/7")).toHaveLength(2);
  });

  it("throws WaitTimeoutError with the pending result when the poll timeout elapses", async () => {
    server
      .on("POST /v1/verify", () => ({ status: 202, json: { id: 8, state: "pending" } }))
      .on("GET /v1/verify/8", () => ({ status: 202, json: { id: 8, state: "pending" } }));
    const err = await client()
      .verify("a@b.co", { timeout: 30, pollInterval: 10 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WaitTimeoutError);
    expect(err).toBeInstanceOf(MailsFitError);
    expect((err as WaitTimeoutError).last).toEqual({ id: 8, state: "pending" });
  });

  it("verifyNoWait does not poll", async () => {
    server.on("POST /v1/verify", () => ({ status: 202, json: { id: 9, state: "pending" } }));
    expect((await client().verifyNoWait("a@b.co")).state).toBe("pending");
    expect(server.requests).toHaveLength(1);
    expect(JSON.parse(server.requests[0]?.body.toString() ?? "")).toEqual({ email: "a@b.co" });
    expect(server.requests[0]?.headers["idempotency-key"]).toMatch(UUID);
  });

  it("verifyBatch validates size and sends the batch", async () => {
    const c = client();
    await expect(c.verifyBatch([])).rejects.toThrow(MailsFitError);
    await expect(c.verifyBatch(Array(101).fill("a@b.co"))).rejects.toThrow(MailsFitError);
    server.on("POST /v1/verify/batch", () => ({
      json: {
        results: [done, { email: "x", error: { code: "invalid", message: "bad" } }],
        pending: 0,
      },
    }));
    const res = await c.verifyBatch(["jane@example.com", "x"], { idempotencyKey: "b1" });
    expect(res.results).toHaveLength(2);
    expect(server.requests[0]?.headers["idempotency-key"]).toBe("b1");
  });

  it("getVerification fetches by id", async () => {
    server.on("GET /v1/verify/7", () => ({ json: done }));
    expect(await client().getVerification(7)).toEqual(done);
  });
});

describe("errors and retries", () => {
  const cases: Array<[number, new (...args: never[]) => ApiError]> = [
    [400, ValidationError],
    [401, AuthenticationError],
    [402, InsufficientCreditsError],
    [403, PermissionError],
    [404, NotFoundError],
    [422, ValidationError],
    [500, ApiError],
  ];
  it.each(cases)("maps HTTP %i to its error class", async (status, cls) => {
    server.on("GET /v1/credits", () => ({
      status,
      json: { error: { code: "some_code", message: "Something failed." } },
      headers: { "x-request-id": "req_1" },
    }));
    const err = await client({ maxRetries: 0 })
      .credits()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(cls);
    expect(err).toMatchObject({
      status,
      code: "some_code",
      message: "Something failed.",
      requestId: "req_1",
    });
  });

  it("reads string error bodies and retry_after from tool endpoints", async () => {
    server.on("GET /v1/tools/mx-lookup", () => ({
      status: 429,
      json: { error: "rate limited", retry_after: 12 },
    }));
    const err = await client({ maxRetries: 0 })
      .tools.run("mx-lookup", { q: "example.com" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err).toMatchObject({ message: "rate limited", retryAfter: 12, code: undefined });
  });

  it("retries 429 honoring Retry-After, then succeeds", async () => {
    server.on(
      "POST /v1/verify",
      () => ({
        status: 429,
        headers: { "retry-after": "0" },
        json: { error: { code: "rate_limited", message: "slow" } },
      }),
      () => ({ json: done }),
    );
    expect(await client().verifyNoWait("jane@example.com")).toEqual(done);
    expect(server.requests).toHaveLength(2);
    // One logical call: the retry reuses the generated Idempotency-Key.
    const [a, b] = server.requests.map((r) => r.headers["idempotency-key"]);
    expect(a).toMatch(UUID);
    expect(b).toBe(a);
  });

  it("gives up after maxRetries on 503 and exposes retryAfter on 429", async () => {
    server.on("GET /v1/credits", () => ({
      status: 503,
      headers: { "retry-after": "0" },
      json: { error: { code: "busy", message: "busy" } },
    }));
    await expect(client({ maxRetries: 2 }).credits()).rejects.toMatchObject({
      status: 503,
      code: "busy",
    });
    expect(server.requests).toHaveLength(3);

    server.reset();
    server.on("GET /v1/credits", () => ({
      status: 429,
      headers: { "retry-after": "3" },
      json: { error: { code: "rate_limited", message: "x" } },
    }));
    const err = await client({ maxRetries: 0 })
      .credits()
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ retryAfter: 3 });
  });

  it("retries network errors on GET but not on POST", async () => {
    server.on(
      "GET /v1/credits",
      () => "drop",
      () => ({ json: { balance: 1 } }),
    );
    expect(await client().credits()).toEqual({ balance: 1 });

    server.reset();
    server.on("POST /v1/verify", () => "drop");
    await expect(client().verifyNoWait("a@b.co")).rejects.toBeInstanceOf(ApiConnectionError);
    expect(server.requests).toHaveLength(1);
  });

  it("times out slow requests as ApiConnectionError", async () => {
    const c = new MailsFit({
      apiKey: KEY,
      baseUrl: server.url,
      allowInsecure: true,
      timeout: 20,
      maxRetries: 0,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        ),
    });
    await expect(c.credits()).rejects.toBeInstanceOf(ApiConnectionError);
  });
});

describe("lists", () => {
  const list = { id: "k3v9q2mx", status: "processing", rows: 2 };

  it("creates from JSON and validates input", async () => {
    server.on("POST /v1/lists", () => ({ status: 202, json: list }));
    const c = client();
    await expect(c.lists.create({ emails: [] })).rejects.toThrow(MailsFitError);
    expect(await c.lists.create({ emails: ["a@b.co"], name: "N" })).toEqual(list);
    expect(JSON.parse(server.requests[0]?.body.toString() ?? "")).toEqual({
      emails: ["a@b.co"],
      name: "N",
    });
    expect(server.requests[0]?.headers["idempotency-key"]).toMatch(UUID);
    await c.lists.create({ emails: ["a@b.co"] }, { idempotencyKey: "mine" });
    expect(server.requests[1]?.headers["idempotency-key"]).toBe("mine");
    // Separate logical calls get separate keys.
    await c.lists.create({ emails: ["a@b.co"] });
    expect(server.requests[2]?.headers["idempotency-key"]).not.toBe(
      server.requests[0]?.headers["idempotency-key"],
    );
  });

  it("uploads a file as multipart", async () => {
    server.on("POST /v1/lists", () => ({ status: 202, json: list }));
    await client().lists.upload({
      file: "email\na@b.co\n",
      filename: "leads.csv",
      name: "Leads",
      email_column: 0,
    });
    const req = server.requests[0];
    expect(req?.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
    expect(req?.headers["idempotency-key"]).toMatch(UUID);
    const body = req?.body.toString() ?? "";
    expect(body).toContain('filename="leads.csv"');
    expect(body).toContain("a@b.co");
    expect(body).toContain('name="email_column"\r\n\r\n0');
  });

  it("lists, gets and waits until done", async () => {
    server
      .on("GET /v1/lists", () => ({ json: { lists: [list] } }))
      .on(
        "GET /v1/lists/k3v9q2mx",
        () => ({ json: list }),
        () => ({ json: { ...list, status: "done" } }),
      );
    const c = client();
    expect((await c.lists.list()).lists).toHaveLength(1);
    expect((await c.lists.waitUntilDone("k3v9q2mx", { pollInterval: 5 })).status).toBe("done");

    server.reset();
    server.on("GET /v1/lists/k3v9q2mx", () => ({ json: list }));
    await expect(
      c.lists.waitUntilDone("k3v9q2mx", { timeout: 20, pollInterval: 5 }),
    ).rejects.toBeInstanceOf(WaitTimeoutError);
  });

  it("downloads CSV bytes and streams with a filter", async () => {
    server.on("GET /v1/lists/k3v9q2mx/download", () => ({
      text: "email,mf_status\na@b.co,deliverable\n",
      headers: { "content-type": "text/csv" },
    }));
    const c = client();
    const bytes = await c.lists.download("k3v9q2mx", { filter: ["deliverable", "risky"] });
    expect(new TextDecoder().decode(bytes)).toContain("a@b.co,deliverable");
    expect(server.requests[0]?.query.get("filter")).toBe("deliverable,risky");
    const stream = await c.lists.downloadStream("k3v9q2mx");
    expect(await new Response(stream).text()).toContain("mf_status");
  });

  it("gets, sets and deletes the list monitor", async () => {
    server
      .on("GET /v1/lists/k3v9q2mx/monitor", () => ({ json: { monitor: null, runs: [] } }))
      .on("PUT /v1/lists/k3v9q2mx/monitor", () => ({ json: { monitor: { interval_days: 7 } } }))
      .on("DELETE /v1/lists/k3v9q2mx/monitor", () => ({ status: 204 }));
    const c = client();
    expect(await c.lists.monitor.get("k3v9q2mx")).toEqual({ monitor: null, runs: [] });
    await c.lists.monitor.set("k3v9q2mx", 7);
    expect(JSON.parse(server.requests[1]?.body.toString() ?? "")).toEqual({ interval_days: 7 });
    await expect(c.lists.monitor.delete("k3v9q2mx")).resolves.toBeUndefined();
  });
});

describe("other resources", () => {
  it("hooks subscribe and unsubscribe", async () => {
    server
      .on("POST /v1/hooks", () => ({
        status: 201,
        json: { id: 3, event: "list.completed", target_url: "https://h.example/x" },
      }))
      .on("DELETE /v1/hooks/3", () => ({ status: 204 }));
    const c = client();
    expect((await c.hooks.subscribe("https://h.example/x", "list.completed")).id).toBe(3);
    expect(JSON.parse(server.requests[0]?.body.toString() ?? "")).toEqual({
      target_url: "https://h.example/x",
      event: "list.completed",
    });
    await c.hooks.unsubscribe(3);
    expect(server.requests[1]?.method).toBe("DELETE");
  });

  it("monitors CRUD and verify", async () => {
    const m = { id: 5, kind: "ip", target: "192.0.2.1" };
    server
      .on("GET /v1/monitors", () => ({ json: { data: [m], limit: 3, interval_hours: 6 } }))
      .on("POST /v1/monitors", () => ({ status: 201, json: m }))
      .on("GET /v1/monitors/5", () => ({ json: { monitor: m, checks: [] } }))
      .on("DELETE /v1/monitors/5", () => ({ status: 204 }))
      .on("POST /v1/monitors/5/verify", () => ({ json: { ...m, verified: true } }));
    const c = client();
    expect((await c.monitors.list()).data).toHaveLength(1);
    expect(await c.monitors.create("192.0.2.1")).toEqual(m);
    expect((await c.monitors.get(5)).monitor).toEqual(m);
    expect((await c.monitors.verify(5)).verified).toBe(true);
    await c.monitors.delete(5);
  });

  it("enrich sends domain and optional email", async () => {
    server.on("POST /v1/enrich", () => ({ json: { domain: "example.com", charged: true } }));
    expect((await client().enrich("example.com", { email: "a@example.com" })).charged).toBe(true);
    expect(JSON.parse(server.requests[0]?.body.toString() ?? "")).toEqual({
      domain: "example.com",
      email: "a@example.com",
    });
  });

  it("placement tests", async () => {
    const t = { id: 1, token: "tok", status: "waiting" };
    server
      .on("GET /v1/placement-tests", () => ({ json: { data: [t] } }))
      .on("POST /v1/placement-tests", () => ({ status: 201, json: t }))
      .on("GET /v1/placement-tests/1", () => ({ json: t }))
      .on("POST /v1/placement-tests/1/sent", () => ({ json: { ...t, sent_at: "now" } }));
    const c = client();
    expect((await c.placementTests.list()).data).toHaveLength(1);
    expect(await c.placementTests.create()).toEqual(t);
    expect(await c.placementTests.get(1)).toEqual(t);
    expect((await c.placementTests.markSent(1)).sent_at).toBe("now");
  });

  it("tools", async () => {
    server
      .on("GET /v1/tools/dkim-checker", (r) => ({
        json: { tool: "dkim-checker", result: { q: r.query.get("q"), s: r.query.get("selector") } },
      }))
      .on("GET /v1/tools/spam-trap-checker", () => ({
        json: { tool: "spam-trap-checker", result: { risk: "low" } },
      }))
      .on("POST /v1/tools/email-finder", () => ({
        status: 202,
        json: { id: 12, status_url: "/v1/tools/runs/12" },
      }))
      .on("POST /v1/tools/domain-search", () => ({
        status: 202,
        json: { id: 13, status_url: "/v1/tools/runs/13" },
      }))
      .on("GET /v1/tools/runs/12", () => ({ json: { id: 12, results: [] } }));
    const c = client();
    expect(
      (await c.tools.run("dkim-checker", { q: "example.com", selector: "s1" })).result,
    ).toEqual({ q: "example.com", s: "s1" });
    expect((await c.tools.spamTrapChecker("a@b.co")).result.risk).toBe("low");
    await expect(c.tools.emailFinder({ first_name: "A", last_name: "B" })).rejects.toThrow(
      MailsFitError,
    );
    expect(
      (await c.tools.emailFinder({ first_name: "A", last_name: "B", domain: "b.co" })).id,
    ).toBe(12);
    expect((await c.tools.domainSearch("b.co")).id).toBe(13);
    expect((await c.tools.getRun(12)).id).toBe(12);
  });

  it("finder tasks create and wait", async () => {
    server
      .on("POST /v1/finder/tasks", () => ({
        status: 202,
        json: { id: 42, status_url: "/v1/finder/tasks/42" },
      }))
      .on(
        "GET /v1/finder/tasks/42",
        () => ({ json: { id: 42, status: "running", results: [] } }),
        () => ({ json: { id: 42, status: "done", results: [{ email: "a@b.co", score: 90 }] } }),
      );
    const c = client();
    await expect(c.finderTasks.create({ first_name: "A", last_name: "B" })).rejects.toThrow(
      MailsFitError,
    );
    const q = await c.finderTasks.create({ first_name: "A", last_name: "B", company: "Acme" });
    const task = await c.finderTasks.waitUntilDone(q.id, { pollInterval: 5 });
    expect(task.status).toBe("done");
    expect(task.results[0]?.email).toBe("a@b.co");
  });
});
