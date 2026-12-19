// A stand-in for the notarobot daemon (stream C) so the UI can be checked alone: it serves the
// live build of web/dist, pairs with a cookie, streams the SSE events a test pushes, and answers
// POST /api/challenges/:id/answer with whatever the test decides. Same routes as packages/api.
import { test as base } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { AnswerResult, ChallengeView, DaemonEvent, Facts, LogResponse } from "../../../packages/api/src/index.ts";
import { plan } from "../../../packages/core/src/index.ts";
import { defaultScreen } from "../../../packages/screen/src/index.ts";
import gitPushJson from "./git-push.json" with { type: "json" };
import npmInstall from "./npm-install.json" with { type: "json" };
import npmPublish from "./npm-publish.json" with { type: "json" };
import remoteMoved from "./remote-moved.json" with { type: "json" };
import sqlite from "./sqlite.json" with { type: "json" };

export const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DIST = join(ROOT, "web/dist");
export const TOKEN = "pair-token-for-tests";
const COOKIE = "notarobot=paired-session";

/** Demo-like git-push facts (Maria's 3 commits are lost) and the canonical program of SPEC 7.1. */
export const gitPush = gitPushJson as { facts: Facts; program: string };

/** Facts per kind of screen, for stream D's default screens. */
export const scenes = {
  sqlite: sqlite as Facts,
  remoteMoved: remoteMoved as Facts,
  npmPublish: npmPublish as Facts,
  npmInstall: npmInstall as Facts,
};

/** The default screen (stream D) for these facts, as the daemon sends it without a model. */
export const screenFor = (facts: Facts) => defaultScreen(facts, plan(facts)).program;

/** A challenge as the daemon first sends it: facts read, screen not written yet. */
export function challenge(id: string, over: Partial<ChallengeView> = {}): ChallengeView {
  const now = Date.now();
  const facts = over.facts ?? gitPush.facts;
  return {
    id,
    command: facts.command.raw,
    cwd: facts.cwd,
    analyzer: facts.analyzer,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 300_000).toISOString(),
    attemptsLeft: 3,
    facts,
    screen: { text: "", done: false, source: "model" },
    status: "open",
    ...over,
  };
}

export type Answered = { id: string; body: unknown };

export type FakeDaemon = {
  url: string;
  /** Sends an event to every open stream, and replays it to streams that connect later. */
  send(e: DaemonEvent): void;
  /** The program in chunks, then `screen-done`. */
  stream(id: string, program: string, chunks?: number): void;
  /** Every answer the page posted, in order. */
  answers: Answered[];
  /** How the daemon answers; the default is `retry`. */
  onAnswer: (a: Answered) => AnswerResult;
  log: LogResponse;
  /** Streams opened so far (reconnects count). */
  connections(): number;
  /** Ends every open stream, as a daemon restart or a sleeping phone would. */
  drop(): void;
  close(): Promise<void>;
};

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};

/** Files of a build, with index.html for every other path. */
export function serveStatic(req: IncomingMessage, res: ServerResponse, dist = DIST) {
  const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
  let file = join(dist, path);
  if (!file.startsWith(dist) || !statSync(file, { throwIfNoEntry: false })?.isFile()) file = join(dist, "index.html");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
}

export const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

export async function startFakeDaemon(port: number): Promise<FakeDaemon> {
  const streams = new Set<ServerResponse>();
  const history: DaemonEvent[] = [];
  let opened = 0;
  const frame = (e: DaemonEvent) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;

  const daemon: FakeDaemon = {
    url: `http://127.0.0.1:${port}`,
    send(e) {
      history.push(e);
      for (const s of streams) s.write(frame(e));
    },
    stream(id, program, chunks = 4) {
      const size = Math.ceil(program.length / chunks);
      for (let i = 0; i < program.length; i += size) {
        daemon.send({ event: "screen-delta", data: { id, text: program.slice(i, i + size) } });
      }
      daemon.send({ event: "screen-done", data: { id, source: "model" } });
    },
    answers: [],
    onAnswer: () => ({ result: "retry", message: "Try again.", attemptsLeft: 2 }),
    log: { entries: [], totals: { challenges: 0, caught: 0, saved: {} } },
    connections: () => opened,
    drop() {
      for (const s of streams) s.end();
      streams.clear();
    },
    close: () =>
      new Promise((done) => {
        daemon.drop();
        server.close(() => done());
        server.closeAllConnections();
      }),
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", daemon.url);
    const paired = req.headers.cookie?.split("; ").includes(COOKIE) ?? false;
    if (url.pathname === "/pair") {
      if (url.searchParams.get("t") !== TOKEN) return json(res, 401, { error: { code: "unpaired", message: "Bad token" } });
      res.writeHead(302, { "set-cookie": `${COOKIE}; HttpOnly; SameSite=Strict; Path=/`, location: "/" });
      return res.end();
    }
    if (!url.pathname.startsWith("/api/")) return serveStatic(req, res);
    if (!paired) return json(res, 401, { error: { code: "unpaired", message: "Pair this browser first" } });
    if (url.pathname === "/api/events") {
      opened++;
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      res.write(": hello\n\n" + history.map(frame).join(""));
      streams.add(res);
      req.on("close", () => streams.delete(res));
      return;
    }
    if (url.pathname === "/api/log") return json(res, 200, daemon.log);
    const answer = /^\/api\/challenges\/([^/]+)\/answer$/.exec(url.pathname);
    if (answer && req.method === "POST") {
      let body = "";
      req.on("data", (c: Buffer) => (body += c));
      req.on("end", () => {
        const a = { id: decodeURIComponent(answer[1]!), body: JSON.parse(body) as unknown };
        daemon.answers.push(a);
        json(res, 200, daemon.onAnswer(a));
      });
      return;
    }
    json(res, 404, { error: { code: "not-found", message: "No such route" } });
  });

  await new Promise<void>((ready) => server.listen(port, "127.0.0.1", ready));
  return daemon;
}

/** Playwright's `test` with a fake daemon per test, on 5284 + the worker's index (two workers). */
export const test = base.extend<{ daemon: FakeDaemon }>({
  daemon: async ({}, use, info) => {
    if (info.parallelIndex > 1) throw new Error("UI specs own ports 5284 and 5285: run them with --workers=2 or fewer");
    const daemon = await startFakeDaemon(5284 + info.parallelIndex);
    await use(daemon);
    await daemon.close();
  },
});
