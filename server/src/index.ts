// The playground server's only entry: handle(Request) → Response. The Vercel function and the dev
// runner both call it. Routes: GET /api/health, POST /api/screen, POST /api/package-check.
// Written by stream D.
import { getCache, ipAddress } from "@vercel/functions";
import type { z } from "zod";
import {
  type ApiError,
  type ErrorCode,
  type Health,
  PackageCheckRequest,
  type PlaygroundEvents,
  ScreenRequest,
} from "../../packages/api/src/index.ts";
import { brief, plan, type Facts, type Plan } from "../../packages/core/src/index.ts";
import { lookupPackages, streamScreen } from "../../packages/remote/src/index.ts";
import { defaultScreen, lint, promptFor } from "../../packages/screen/src/index.ts";
import { allowance, type Limit, type Store } from "./allowance.ts";
import { packageFacts } from "./packages.ts";
import { SCENARIOS } from "./scenarios.ts";

type Done = z.infer<typeof PlaygroundEvents.done>;
type Send = (event: keyof typeof PlaygroundEvents, data: unknown) => void;

export type Deps = {
  /** The one origin whose POST requests are accepted. */
  allowedOrigin: string;
  /** Whether the model key is set. */
  modelConfigured: boolean;
  /** Whether the Monid key is set. */
  monidConfigured: boolean;
  /** `on`: the model writes screens; `off`: default screens; `stub`: the default screen streamed in chunks. */
  model?: "on" | "off" | "stub";
  stream?: typeof streamScreen;
  lookup?: typeof lookupPackages;
  store?: Store;
  now?: () => number;
  limits?: { screen: Limit; package: Limit };
  monidMaxCostUsd?: number;
  /** Recorded scenario facts by slug; `scripts/record-scenarios.ts` writes the real ones. */
  scenarios?: Record<string, Facts>;
};

/** Model and lookup budgets (SPEC §8: 8 s for npm and Monid). Past the model's, the default screen. */
const MODEL_MS = 20_000;
const LOOKUP_MS = 8_000;
const STUB_CHUNK = 48;

function errorResponse(status: number, code: ErrorCode, message: string): Response {
  return Response.json({ error: { code, message } } satisfies ApiError, { status });
}

/** `text/event-stream` written by `run`; a client that leaves aborts `signal`. */
function eventStream(run: (send: Send, signal: AbortSignal) => Promise<void>): Response {
  const left = new AbortController();
  const bytes = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(out) {
      const send: Send = (event, data) => {
        if (!left.signal.aborted) out.enqueue(bytes.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        await run(send, left.signal);
      } catch (cause) {
        send("error", { code: "upstream", message: cause instanceof Error ? cause.message : "upstream failed" });
      }
      if (!left.signal.aborted) out.close();
    },
    cancel: () => left.abort(),
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
}

type Route = { method: "GET" | "POST"; run: (request: Request) => Promise<Response> };

export function createHandler(deps: Deps): (request: Request) => Promise<Response> {
  const mode = deps.model ?? (deps.modelConfigured ? "on" : "off");
  const stream = deps.stream ?? streamScreen;
  const lookup = deps.lookup ?? lookupPackages;
  const now = deps.now ?? Date.now;
  const limits = deps.limits ?? { screen: { ip: 5, all: 200 }, package: { ip: 5, all: 60 } };
  const scenarios = deps.scenarios ?? SCENARIOS;
  const day = deps.store ? allowance(deps.store, now) : null;

  /** The model's screen, linted; any failure gives the default screen (SPEC §8). */
  async function screen(facts: Facts, p: Plan, send: Send, signal: AbortSignal): Promise<Done> {
    const fallback = { ...defaultScreen(facts, p), source: "default" as const };
    if (mode === "stub") {
      for (let i = 0; i < fallback.program.length; i += STUB_CHUNK) send("delta", { text: fallback.program.slice(i, i + STUB_CHUNK) });
    }
    if (mode !== "on") return fallback;
    try {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(MODEL_MS)]);
      const program = await stream(promptFor(brief(facts), p), (text) => send("delta", { text }), timeout);
      const linted = lint(program, facts, p);
      if (linted.ok) return { program, choice: linted.choice, consequence: linted.consequence, source: "model" };
    } catch {
      // Slow, failed or cut off: the default screen below.
    }
    return fallback;
  }

  /** Limits, then today's cache, then `work`; a model screen is cached for the rest of the day. */
  async function limited(
    request: Request,
    route: "screen" | "package",
    key: string,
    work: (send: Send, signal: AbortSignal) => Promise<{ facts: Facts; plan: Plan; done: Done | null } | null>,
  ): Promise<Response> {
    // Vercel sets x-real-ip; the dev runner has none, so every local caller shares one allowance.
    const ip = ipAddress(request) ?? "unknown";
    const spent = () => errorResponse(429, "allowance-spent", "Today's allowance for this is spent; try again tomorrow");
    if (day && !(await day.takeIp(route, ip, limits[route]))) return spent();
    type Kept = { facts: Facts; plan: Plan; done: Done | null };
    const kept = day ? await day.cached<Kept>(route, key) : null;
    if (kept) {
      return eventStream(async (send) => {
        send("facts", { facts: kept.facts, plan: kept.plan });
        if (kept.done) send("delta", { text: kept.done.program });
        if (kept.done) send("done", kept.done);
      });
    }
    if (day && !(await day.takeAll(route, limits[route]))) return spent();
    return eventStream(async (send, signal) => {
      const result = await work(send, signal);
      // A default screen after a model failure is not kept: the next visitor gets another try.
      const failed = mode === "on" && result?.done?.source === "default";
      if (result && day && !failed) await day.remember(route, key, result);
    });
  }

  const routes: Record<string, Route> = {
    "/api/health": {
      method: "GET",
      run: async () => {
        const left = day ? { screens: await day.left("screen", limits.screen), packages: await day.left("package", limits.package) } : null;
        const health: Health = { ok: true, model: deps.modelConfigured, monid: deps.monidConfigured, allowance: left, origin: deps.allowedOrigin };
        return Response.json(health);
      },
    },
    "/api/screen": {
      method: "POST",
      run: async (request) => {
        const body = ScreenRequest.safeParse(await request.json().catch(() => null));
        if (!body.success) return errorResponse(400, "bad-request", "Expected { slug }");
        const facts = scenarios[body.data.slug];
        if (!facts) return errorResponse(404, "not-found", `No scenario ${body.data.slug}`);
        return limited(request, "screen", body.data.slug, async (send, signal) => {
          const p = plan(facts);
          send("facts", { facts, plan: p });
          const done = await screen(facts, p, send, signal);
          send("done", done);
          return { facts, plan: p, done };
        });
      },
    },
    "/api/package-check": {
      method: "POST",
      run: async (request) => {
        const body = PackageCheckRequest.safeParse(await request.json().catch(() => null));
        if (!body.success) return errorResponse(400, "bad-request", "Expected { names: 1 to 3 npm package names }");
        const names = [...new Set(body.data.names)].sort();
        return limited(request, "package", names.join(" "), async (send, signal) => {
          const started = now();
          const found = await lookup(names, {
            maxCostUsd: deps.monidMaxCostUsd ?? 0.01,
            signal: AbortSignal.any([signal, AbortSignal.timeout(LOOKUP_MS)]),
          });
          const facts = packageFacts(found, now(), now() - started);
          const p = plan(facts);
          send("facts", { facts, plan: p });
          // Nothing flagged: the install would run with no challenge, so there is no screen.
          if (facts.atRisk === 0) return { facts, plan: p, done: null };
          const done = await screen(facts, p, send, signal);
          send("done", done);
          return { facts, plan: p, done };
        });
      },
    },
  };

  return async (request) => {
    // First of all, before the route is looked up or the body is read.
    if (request.method === "POST" && request.headers.get("origin") !== deps.allowedOrigin) {
      return errorResponse(403, "forbidden-origin", "This origin may not call the API");
    }
    const { pathname } = new URL(request.url);
    const route = routes[pathname];
    if (!route) return errorResponse(404, "not-found", `No route for ${pathname}`);
    if (request.method !== route.method) {
      return errorResponse(405, "method-not-allowed", `${pathname} accepts ${route.method} only`);
    }
    return route.run(request);
  };
}

/**
 * `ALLOWED_ORIGIN`, else the production domain Vercel sets on every deployment
 * (`VERCEL_PROJECT_PRODUCTION_URL`, a host without the scheme), else the local Vite origin.
 */
export function allowedOriginFrom(env: Record<string, string | undefined>): string {
  if (env.ALLOWED_ORIGIN) return env.ALLOWED_ORIGIN;
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "http://127.0.0.1:5283";
}

const env = process.env;
const num = (value: string | undefined, fallback: number) => (value && Number.isFinite(Number(value)) ? Number(value) : fallback);
const modelEnv = env.NOTAROBOT_MODEL;

export const handle: (request: Request) => Promise<Response> = createHandler({
  allowedOrigin: allowedOriginFrom(env),
  modelConfigured: Boolean(env.ANTHROPIC_API_KEY),
  monidConfigured: Boolean(env.MONID_API_KEY),
  model: modelEnv === "off" || modelEnv === "stub" ? modelEnv : env.ANTHROPIC_API_KEY ? "on" : "off",
  store: getCache({ namespace: "notarobot" }),
  limits: {
    screen: { ip: num(env.DAILY_SCREEN_LIMIT_IP, 5), all: num(env.DAILY_SCREEN_LIMIT_ALL, 200) },
    package: { ip: num(env.DAILY_PACKAGE_LIMIT_IP, 5), all: num(env.DAILY_PACKAGE_LIMIT_ALL, 60) },
  },
  monidMaxCostUsd: num(env.MONID_MAX_COST_USD, 0.01),
});
