import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export interface MockResponse {
  status?: number;
  json?: unknown;
  text?: string;
  headers?: Record<string, string>;
}

export type Handler = (req: RecordedRequest) => MockResponse | "drop";

/** A local HTTP server answering from a route table; records every request. */
export class MockServer {
  readonly requests: RecordedRequest[] = [];
  private routes = new Map<string, Handler[]>();
  private server: Server;
  url = "";

  constructor() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const u = new URL(req.url ?? "/", "http://localhost");
        const recorded: RecordedRequest = {
          method: req.method ?? "GET",
          path: u.pathname,
          query: u.searchParams,
          headers: req.headers,
          body: Buffer.concat(chunks),
        };
        this.requests.push(recorded);
        const queue = this.routes.get(`${recorded.method} ${recorded.path}`);
        // Each handler answers once; the last one repeats.
        const handler = queue && (queue.length > 1 ? queue.shift() : queue[0]);
        if (!handler) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { code: "not_found", message: "no route" } }));
          return;
        }
        const out = handler(recorded);
        if (out === "drop") {
          req.socket.destroy();
          return;
        }
        const headers = { ...out.headers };
        let body = out.text ?? "";
        if (out.json !== undefined) {
          headers["content-type"] = "application/json";
          body = JSON.stringify(out.json);
        }
        res.writeHead(out.status ?? 200, headers);
        res.end(body);
      });
    });
  }

  /** Adds handlers for `METHOD /path`, answered in order. */
  on(route: string, ...handlers: Handler[]): this {
    this.routes.set(route, [...(this.routes.get(route) ?? []), ...handlers]);
    return this;
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  reset(): void {
    this.routes.clear();
    this.requests.length = 0;
  }
}
