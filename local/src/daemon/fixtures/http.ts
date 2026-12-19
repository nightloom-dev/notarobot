// Test helpers: a raw HTTP call (any Host, Origin or source address) and an SSE reader.
import { request, type IncomingHttpHeaders } from "node:http";
import { text } from "node:stream/consumers";

export type Reply = { status: number; headers: IncomingHttpHeaders; body: string };

export function call(
  port: number,
  method: string,
  path: string,
  opts: { headers?: Record<string, string>; body?: unknown; localAddress?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: opts.headers, localAddress: opts.localAddress }, (res) =>
      text(res).then((body) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }), reject),
    );
    req.on("error", reject);
    req.end(opts.body === undefined ? undefined : JSON.stringify(opts.body));
  });
}

/** Reads `GET /api/events`; `next(name)` resolves with the data of the next event of that name. */
export function sse(port: number, cookie: string) {
  const seen: { event: string; data: unknown }[] = [];
  let wake = () => {};
  let buffer = "";
  const req = request({ host: "127.0.0.1", port, path: "/api/events", headers: { cookie } }, (res) => {
    res.setEncoding("utf8");
    res.on("data", (chunk: string) => {
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data) seen.push({ event, data: JSON.parse(data) });
      }
      wake();
    });
  });
  req.on("error", () => {});
  req.end();
  let read = 0;
  return {
    async next(name: string): Promise<any> {
      for (;;) {
        const i = seen.findIndex((e, n) => n >= read && e.event === name);
        if (i >= 0) {
          read = i + 1;
          return seen[i]!.data;
        }
        await new Promise<void>((done) => (wake = done));
      }
    },
    /** The data of every event of that name so far. */
    all: (name: string): any[] => seen.filter((e) => e.event === name).map((e) => e.data),
    close: () => req.destroy(),
  };
}
