// A stand-in for the playground on Vercel: the playground build (web/dist/playground), recorded
// scenarios made from the UI fixtures, and the two server routes (stream D) answering with the
// events a test decides. Same shapes as packages/api.
import { test as base } from "@playwright/test";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { Facts, PlaygroundEvent, Scenario } from "../../../packages/api/src/index.ts";
import { plan } from "../../../packages/core/src/index.ts";
import { defaultScreen, lint } from "../../../packages/screen/src/index.ts";
import { gitPush, json, ROOT, scenes, serveStatic } from "./fake-daemon.ts";

const DIST = join(ROOT, "web/dist/playground");

/** A scenario as stream D records it: the model's program when given (it must pass lint), else the default. */
export function scenario(slug: string, title: string, facts: Facts, program?: string): Scenario {
  const p = plan(facts);
  const linted = program ? lint(program, facts, p) : null;
  if (linted && !linted.ok) throw new Error(linted.errors.join("; "));
  const screen = linted?.ok ? { program: program!, ...linted } : defaultScreen(facts, p);
  return {
    slug,
    title,
    command: facts.command.raw,
    facts,
    plan: p,
    screen: { program: screen.program, choice: screen.choice, consequence: screen.consequence },
    recordedAt: "2026-12-19T12:00:00.000Z",
    model: program ? "claude-sonnet-5-5" : "default",
  };
}

export const SCENARIOS = [
  scenario("force-push", "Force push over a teammate's work", gitPush.facts, gitPush.program),
  scenario("delete-without-where", "DELETE without WHERE", scenes.sqlite),
  scenario("npm-publish-env", "npm publish with a .env inside", scenes.npmPublish),
  scenario("force-push-moved", "Force push after the remote moved", scenes.remoteMoved),
  scenario("npm-install-removed", "npm install of a removed package", scenes.npmInstall),
];

export type FakePlayground = {
  url: string;
  /** What `POST /api/screen` and `POST /api/package-check` stream; null answers allowance-spent. */
  screen: PlaygroundEvent[] | null;
  packages: PlaygroundEvent[] | null;
  /** True: /scenarios/* are stream D's recorded files as built into the playground, not the fixtures. */
  recorded: boolean;
  /** Bodies the page posted, by route. */
  posted: { path: string; body: unknown }[];
  close(): Promise<void>;
};

const sse = (res: ServerResponse, events: PlaygroundEvent[]) => {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  for (const e of events) res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
  res.end();
};

/** A screen as the model streams it: the program in chunks, then `done` with the whole screen. */
export function streamed({ program, choice, consequence }: Scenario["screen"], chunks = 4): PlaygroundEvent[] {
  const size = Math.ceil(program.length / chunks);
  const deltas: PlaygroundEvent[] = [];
  for (let i = 0; i < program.length; i += size) deltas.push({ event: "delta", data: { text: program.slice(i, i + size) } });
  return [...deltas, { event: "done", data: { program, choice, consequence, source: "model" } }];
}

export async function startFakePlayground(port: number): Promise<FakePlayground> {
  const pg: FakePlayground = {
    url: `http://127.0.0.1:${port}`,
    screen: null,
    packages: null,
    recorded: false,
    posted: [],
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", pg.url).pathname;
    if (pg.recorded && path.startsWith("/scenarios/")) return serveStatic(req, res, DIST);
    if (path === "/scenarios/index.json") return json(res, 200, SCENARIOS.map(({ slug, title, command }) => ({ slug, title, command })));
    const one = /^\/scenarios\/([a-z0-9-]+)\.json$/.exec(path);
    if (one) {
      const s = SCENARIOS.find((x) => x.slug === one[1]);
      return s ? json(res, 200, s) : json(res, 404, { error: { code: "not-found", message: "No such scenario" } });
    }
    if (!path.startsWith("/api/")) return serveStatic(req, res, DIST);
    let body = "";
    req.on("data", (c: Buffer) => (body += c));
    req.on("end", () => {
      pg.posted.push({ path, body: JSON.parse(body || "null") as unknown });
      const events = path === "/api/screen" ? pg.screen : path === "/api/package-check" ? pg.packages : undefined;
      if (events === undefined) return json(res, 404, { error: { code: "not-found", message: "No such route" } });
      if (events === null) return json(res, 429, { error: { code: "allowance-spent", message: "Come back tomorrow" } });
      sse(res, events);
    });
  });
  await new Promise<void>((ready) => server.listen(port, "127.0.0.1", ready));
  return pg;
}

/** Playwright's `test` with a fake playground per test, on the same ports as the fake daemon. */
export const test = base.extend<{ pg: FakePlayground }>({
  pg: async ({}, use, info) => {
    if (info.parallelIndex > 1) throw new Error("UI specs own ports 5284 and 5285: run them with --workers=2 or fewer");
    const pg = await startFakePlayground(5284 + info.parallelIndex);
    await use(pg);
    await pg.close();
  },
});
