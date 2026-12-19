// The daemon (SPEC §2 Phone, §8; ARCHITECTURE Runtime): node:http on the LAN. Loopback-only
// /hook/challenge held open until a verdict, /pair sets the cookie, /api/* needs it (SSE events,
// answers, log), POSTs with a foreign Origin are refused, and everything else is web/dist.
// Written by stream C.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { Answer, HookRequest, PairQuery, type ErrorCode } from "../../../packages/api/src/index.ts";
import { createChallenges, settingsFromEnv, type Challenges } from "../challenges/index.ts";

const COOKIE = "notarobot";
const WEB_DIST = fileURLToPath(new URL("../../../web/dist", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json",
};

/** The pairing token in `<configDir>/token` (0600), made on first start and kept after. */
export function readToken(configDir: string): string {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const file = join(configDir, "token");
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("base64url"), { mode: 0o600, flag: "wx" });
  chmodSync(file, 0o600);
  return readFileSync(file, "utf8").trim();
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Only the address the hook uses; any other, 127.0.0.2 included, is refused. */
const loopback = (addr = "") => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(addr);
/** An IP literal or localhost: a DNS name could be rebound to this machine by a web page. */
const knownHost = (host = "") => /^(localhost|[\d.]+|\[[\da-f:.]+\])(:\d+)?$/i.test(host);

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
}
const fail = (res: ServerResponse, status: number, code: ErrorCode, message: string) =>
  json(res, status, { error: { code, message } });

async function body(req: IncomingMessage): Promise<unknown> {
  try {
    return JSON.parse(await text(req));
  } catch {
    return undefined;
  }
}

export type DaemonOptions = {
  port: number;
  /** 0.0.0.0 for the phone on the LAN; tests use 127.0.0.1. */
  host: string;
  configDir: string;
  challenges: Challenges;
  webDist?: string;
};

/** Starts the HTTP server; resolves once it listens. `port` 0 picks a free one. */
export async function startDaemon(opts: DaemonOptions): Promise<{ server: Server; port: number; token: string }> {
  const { challenges, webDist = WEB_DIST } = opts;
  const token = readToken(opts.configDir);

  const paired = (req: IncomingMessage) => {
    const cookie = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
    return cookie !== undefined && same(cookie.slice(COOKIE.length + 1), token);
  };

  async function hook(req: IncomingMessage, res: ServerResponse) {
    const parsed = HookRequest.safeParse(await body(req));
    if (!parsed.success) return fail(res, 400, "bad-request", "Not a HookRequest.");
    const abort = new AbortController();
    res.on("close", () => res.writableEnded || abort.abort());
    try {
      json(res, 200, await challenges.open(parsed.data, abort.signal));
    } catch (err) {
      console.error("notarobot: challenge failed:", err);
      fail(res, 500, "upstream", (err as Error).message);
    }
  }

  function events(res: ServerResponse) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write(": paired\n\n");
    const unsubscribe = challenges.subscribe((e) => res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`));
    res.on("close", unsubscribe);
  }

  async function answer(id: string, req: IncomingMessage, res: ServerResponse) {
    const parsed = Answer.safeParse(await body(req));
    if (!parsed.success) return fail(res, 400, "bad-request", "Not an answer.");
    const result = challenges.answer(id, parsed.data);
    return result ? json(res, 200, result) : fail(res, 404, "not-found", "No such challenge.");
  }

  function serveStatic(path: string, res: ServerResponse) {
    let file = resolve(webDist, `.${decodeURIComponent(path)}`);
    if (file !== webDist && !file.startsWith(webDist + sep)) return fail(res, 404, "not-found", "Not found.");
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(webDist, "index.html");
    if (!existsSync(file)) return fail(res, 404, "not-found", "web/dist is missing: run `npm run build`.");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://daemon");
    const post = req.method === "POST";
    if (!knownHost(req.headers.host)) return fail(res, 403, "forbidden-origin", "Unknown host.");
    if (post && req.headers.origin !== undefined && req.headers.origin !== `http://${req.headers.host}`)
      return fail(res, 403, "forbidden-origin", "Foreign origin.");

    if (url.pathname.startsWith("/hook/")) {
      if (!loopback(req.socket.remoteAddress)) return fail(res, 403, "forbidden-origin", "Loopback only.");
      if (url.pathname !== "/hook/challenge") return fail(res, 404, "not-found", "Not found.");
      return post ? hook(req, res) : fail(res, 405, "method-not-allowed", "POST only.");
    }
    if (url.pathname === "/pair") {
      const q = PairQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!q.success || !same(q.data.t, token)) return fail(res, 401, "unpaired", "Wrong pairing link.");
      const cookie = `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;
      return res.writeHead(302, { "set-cookie": cookie, location: "/" }).end();
    }
    if (url.pathname.startsWith("/api/")) {
      if (!paired(req)) return fail(res, 401, "unpaired", "Open the pairing link first.");
      const answerId = /^\/api\/challenges\/([^/]+)\/answer$/.exec(url.pathname)?.[1];
      if (answerId) return post ? answer(answerId, req, res) : fail(res, 405, "method-not-allowed", "POST only.");
      if (post) return fail(res, 405, "method-not-allowed", "GET only.");
      if (url.pathname === "/api/events") return events(res);
      if (url.pathname === "/api/log") return json(res, 200, challenges.log(Number(url.searchParams.get("limit")) || undefined));
      return fail(res, 404, "not-found", "Not found.");
    }
    return req.method === "GET" ? serveStatic(url.pathname, res) : fail(res, 405, "method-not-allowed", "GET only.");
  }

  const server = createServer((req, res) => {
    route(req, res).catch((err) => {
      console.error("notarobot:", err);
      if (!res.headersSent) fail(res, 500, "upstream", "Daemon error.");
    });
  });
  await new Promise<void>((done, reject) => server.once("error", reject).listen(opts.port, opts.host, done));
  return { server, port: (server.address() as AddressInfo).port, token };
}

/** `notarobot start`: the daemon on the LAN with the real challenges, the QR and the links. */
export async function serve(env: { port: number; configDir: string }): Promise<void> {
  const repoEnv = fileURLToPath(new URL("../../../.env", import.meta.url));
  if (existsSync(repoEnv)) process.loadEnvFile(repoEnv);
  const challenges = createChallenges({ settings: settingsFromEnv(process.env), logFile: join(env.configDir, "log.jsonl") });
  const host = process.env.NOTAROBOT_HOST || "0.0.0.0"; // 127.0.0.1: desktop only, no phone
  const { port, token } = await startDaemon({ ...env, host, challenges });
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((i) => i?.family === "IPv4" && !i.internal)?.address;
  const desktop = `http://127.0.0.1:${port}/pair?t=${token}`;
  console.log(`I'm Not a Robot is listening on port ${port}.`);
  if (lan && host === "0.0.0.0") {
    const phone = `http://${lan}:${port}/pair?t=${token}`;
    console.log(`\nPhone (same Wi-Fi): scan this, or open ${phone}\n`);
    console.log(await QRCode.toString(phone, { type: "terminal", small: true }));
  }
  console.log(`Desktop: ${desktop}`);
}
