import { describe, expect, it, vi } from "vitest";
import { Health, PlaygroundEvents } from "../../packages/api/src/index.ts";
import { plan, type PackageFact } from "../../packages/core/src/index.ts";
import { defaultScreen } from "../../packages/screen/src/index.ts";
import type { Store } from "./allowance.ts";
import { createHandler, type Deps } from "./index.ts";
import { SCENARIOS } from "./scenarios.ts";

const ORIGIN = "https://notarobot.example";
const NOW = Date.parse("2026-12-20T12:00:00Z");
const DAY = 86_400_000;
const push = SCENARIOS["force-push"]!;

/** The runtime cache, as a Map. */
function mapStore(): Store {
  const m = new Map<string, unknown>();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
}

/** A lint-valid program the default screen never writes: proves the model's screen was kept. */
const MODEL_PROGRAM = defaultScreen(push, plan(push)).program.replace(
  "Select all commits you are about to destroy",
  "Pick every commit this push deletes",
);

function chunked(program: string): Deps["stream"] {
  return vi.fn(async (_prompt, onDelta) => {
    for (let i = 0; i < program.length; i += 40) onDelta(program.slice(i, i + 40));
    return program;
  });
}

function setup(deps: Partial<Deps> = {}) {
  const handle = createHandler({
    allowedOrigin: ORIGIN, modelConfigured: true, monidConfigured: true, model: "on",
    stream: chunked(MODEL_PROGRAM), lookup: vi.fn(), store: mapStore(), now: () => NOW, ...deps,
  });
  return (path: string, body: unknown, ip = "203.0.113.7") =>
    handle(new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", "x-real-ip": ip },
      body: JSON.stringify(body),
    }));
}

/** Reads a whole event stream and checks every event against its schema. */
async function events(response: Response) {
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  const text = await response.text();
  return text.trim().split("\n\n").map((block) => {
    const [, event] = block.match(/^event: (\w+)$/m)!;
    const data = JSON.parse(block.match(/^data: (.*)$/m)![1]!);
    return { event, data: PlaygroundEvents[event as keyof typeof PlaygroundEvents].parse(data) } as { event: string; data: any };
  });
}

describe("POST /api/screen", () => {
  it("streams facts, the model's chunks, then the linted screen", async () => {
    const stream = chunked(MODEL_PROGRAM);
    const got = await events(await setup({ stream })("/api/screen", { slug: "force-push" }));
    expect(got[0]).toEqual({ event: "facts", data: { facts: push, plan: plan(push) } });
    const deltas = got.filter((e) => e.event === "delta").map((e) => e.data.text);
    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.join("")).toBe(MODEL_PROGRAM);
    expect(got.at(-1)).toMatchObject({
      event: "done",
      data: { program: MODEL_PROGRAM, source: "model", choice: { kind: "select-all" }, consequence: "This would delete {who:lost}'s {n:lost} commits" },
    });
    // The model saw the brief only: no author, email or commit subject of the facts.
    const { system, user } = vi.mocked(stream!).mock.calls[0]![0];
    const secret = push.facts.flatMap((f) => (f.kind === "commit" ? [f.author, f.email, f.subject] : []));
    for (const text of secret) expect(`${system}${user}`).not.toContain(text);
  });

  it("keeps the default screen when the model's program fails lint, errors or is off", async () => {
    const fallback = defaultScreen(push, plan(push)).program;
    for (const deps of [
      { stream: chunked(MODEL_PROGRAM.replace("Pick every", "Pick all 3")) },
      { stream: vi.fn(async () => { throw new Error("529 overloaded"); }) },
      { model: "off" as const },
    ]) {
      const got = await events(await setup(deps)("/api/screen", { slug: "force-push" }));
      expect(got.at(-1)).toMatchObject({ event: "done", data: { program: fallback, source: "default" } });
    }
  });

  it("stub mode streams the default screen in chunks with no model call", async () => {
    const stream = chunked(MODEL_PROGRAM);
    const got = await events(await setup({ model: "stub", stream })("/api/screen", { slug: "force-push" }));
    const fallback = defaultScreen(push, plan(push)).program;
    expect(got.filter((e) => e.event === "delta").map((e) => e.data.text).join("")).toBe(fallback);
    expect(got.at(-1)).toMatchObject({ event: "done", data: { source: "default" } });
    expect(stream).not.toHaveBeenCalled();
  });

  it("answers 400 for a bad body and 404 for an unknown scenario, before any limit", async () => {
    const call = setup({ limits: { screen: { ip: 0, all: 0 }, package: { ip: 0, all: 0 } } });
    expect(await (await call("/api/screen", { slug: "Force Push" })).json()).toMatchObject({ error: { code: "bad-request" } });
    const missing = await call("/api/screen", { slug: "nope" });
    expect([missing.status, await missing.json()]).toMatchObject([404, { error: { code: "not-found" } }]);
  });
});

describe("AC-24 playground limits", () => {
  it("the 6th screen from one IP in a day is allowance-spent; repeats hit the cache", async () => {
    const stream = chunked(MODEL_PROGRAM);
    const call = setup({ stream });
    for (let i = 0; i < 5; i++) {
      const got = await events(await call("/api/screen", { slug: "force-push" }));
      expect(got.at(-1)).toMatchObject({ event: "done", data: { program: MODEL_PROGRAM, source: "model" } });
    }
    expect(stream).toHaveBeenCalledTimes(1);
    const sixth = await call("/api/screen", { slug: "force-push" });
    expect(sixth.status).toBe(429);
    expect(await sixth.json()).toMatchObject({ error: { code: "allowance-spent" } });
    // Another visitor still has a full day.
    expect((await call("/api/screen", { slug: "force-push" }, "198.51.100.2")).status).toBe(200);
  });

  it("a default screen is not cached: the next visitor asks the model again", async () => {
    const stream = vi.fn(async () => { throw new Error("timeout"); });
    const call = setup({ stream });
    await events(await call("/api/screen", { slug: "force-push" }));
    await events(await call("/api/screen", { slug: "force-push" }, "198.51.100.2"));
    expect(stream).toHaveBeenCalledTimes(2);
  });

  it("the global limit counts misses only, and both limits start again the next day", async () => {
    let now = NOW;
    const store = mapStore();
    const scenarios = { a: push, b: push, c: push };
    const call = setup({ store, now: () => now, scenarios, limits: { screen: { ip: 5, all: 2 }, package: { ip: 5, all: 2 } } });
    expect((await call("/api/screen", { slug: "a" }, "192.0.2.1")).status).toBe(200);
    expect((await call("/api/screen", { slug: "b" }, "192.0.2.2")).status).toBe(200);
    expect((await call("/api/screen", { slug: "a" }, "192.0.2.3")).status).toBe(200); // cached
    expect((await call("/api/screen", { slug: "c" }, "192.0.2.3")).status).toBe(429);
    now += DAY;
    expect((await call("/api/screen", { slug: "c" }, "192.0.2.3")).status).toBe(200);
  });

  it("the 6th package check from one IP is allowance-spent; a repeat in any order hits the cache", async () => {
    const lookup = vi.fn(async (names: string[]) => names.map((name) => pkg(name, { holding: name === "crossenv" })));
    const call = setup({ lookup, model: "off" });
    for (let i = 0; i < 5; i++) {
      const names = i % 2 ? ["zod", "crossenv"] : ["crossenv", "zod"];
      const got = await events(await call("/api/package-check", { names }));
      expect(got.map((e) => e.event)).toContain("done");
    }
    expect(lookup).toHaveBeenCalledTimes(1);
    const sixth = await call("/api/package-check", { names: ["left-pad"] });
    expect([sixth.status, await sixth.json()]).toMatchObject([429, { error: { code: "allowance-spent" } }]);
  });

  it("/api/health shows what is left today for everyone", async () => {
    const store = mapStore();
    const limits = { screen: { ip: 5, all: 10 }, package: { ip: 5, all: 4 } };
    const call = setup({ store, limits });
    await events(await call("/api/screen", { slug: "force-push" }));
    const handle = createHandler({ allowedOrigin: ORIGIN, modelConfigured: true, monidConfigured: false, store, limits, now: () => NOW });
    const health = Health.parse(await (await handle(new Request("http://localhost/api/health"))).json());
    expect(health.allowance).toEqual({ screens: 9, packages: 4 });
  });
});

function pkg(name: string, more: Partial<PackageFact> = {}): PackageFact {
  return {
    id: `npm:${name}`, kind: "package", name, exists: true, createdAt: "2019-01-01T00:00:00Z",
    latest: "1.0.0", holding: false, weeklyDownloads: 50_000, installScripts: false, monidUsd: 0.0027, ...more,
  };
}

describe("POST /api/package-check", () => {
  it("flags the holding package, keeps the real one as a decoy, and passes the Monid cap", async () => {
    const lookup = vi.fn(async (names: string[]) => names.map((name) => pkg(name, { holding: name === "crossenv" })));
    const got = await events(await setup({ lookup, monidMaxCostUsd: 0.004 })("/api/package-check", { names: ["zod", "crossenv"] }));
    expect(lookup).toHaveBeenCalledWith(["crossenv", "zod"], expect.objectContaining({ maxCostUsd: 0.004 }));
    const { facts } = got[0]!.data;
    expect(facts.sets).toEqual([
      { id: "flagged", unit: "packages", factIds: ["p1"], total: 1 },
      { id: "existing", unit: "packages", factIds: ["p2"], total: 1 },
    ]);
    expect(facts.facts.map((f: PackageFact) => [f.id, f.name])).toEqual([["p1", "crossenv"], ["p2", "zod"]]);
    expect(got.at(-1)?.event).toBe("done");
  });

  it("flags a package created this month, and one with install scripts and few downloads", async () => {
    const lookup = vi.fn(async () => [
      pkg("fresh", { createdAt: new Date(NOW - 3 * DAY).toISOString() }),
      pkg("quiet", { installScripts: true, weeklyDownloads: 12 }),
      pkg("busy", { installScripts: true }),
      pkg("gone", { exists: false, holding: false }),
    ]);
    const got = await events(await setup({ lookup, model: "off" })("/api/package-check", { names: ["fresh", "quiet", "busy"] }));
    const { facts } = got[0]!.data;
    expect(facts.sets[0].factIds).toEqual(["p1", "p2"]);
    expect(facts.sets[1].factIds).toEqual(["p3"]);
    expect(facts.facts.find((f: PackageFact) => f.name === "gone")).toBeDefined(); // context only, in no set
  });

  it("one flagged name alone is typed back", async () => {
    const lookup = vi.fn(async () => [pkg("crossenv", { holding: true })]);
    const got = await events(await setup({ lookup, model: "off" })("/api/package-check", { names: ["crossenv"] }));
    expect(got.at(-1)?.data.choice).toEqual({ kind: "type-back", fact: "t1" });
  });

  it("nothing flagged: the facts and no screen, since the install would run unchallenged", async () => {
    const lookup = vi.fn(async () => [pkg("zod")]);
    const got = await events(await setup({ lookup })("/api/package-check", { names: ["zod"] }));
    expect(got.map((e) => e.event)).toEqual(["facts"]);
    expect(got[0]!.data.facts.atRisk).toBe(0);
  });

  it("a lookup that fails ends the stream with an upstream error", async () => {
    const lookup = vi.fn(async () => { throw new Error("registry answered 503"); });
    const got = await events(await setup({ lookup })("/api/package-check", { names: ["zod"] }));
    expect(got).toEqual([{ event: "error", data: { code: "upstream", message: "registry answered 503" } }]);
  });

  it("refuses more than 3 names or a name npm would not accept", async () => {
    for (const names of [["a", "b", "c", "d"], ["Not A Name"], []]) {
      expect((await setup()("/api/package-check", { names })).status).toBe(400);
    }
  });
});
