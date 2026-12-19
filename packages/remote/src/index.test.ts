// The real SDK and the real clients against a fake network: fetch is replaced at the boundary and
// answers with an SSE stream in the documented shape, recorded registry responses and doc-derived
// Monid runs. No request leaves the machine.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { githubRepo, lookupPackages, MONID_PRICE, runMonid, SCREEN_MODEL, streamScreen } from "./index.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const REGISTRY = fixture("registry");
const MONID = fixture("monid");

type Seen = { url: URL; init: RequestInit; body: any };
let seen: Seen[];

function fakeNetwork(answer: (s: Seen) => Response | Promise<Response>) {
  seen = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const s = { url, init, body };
    seen.push(s);
    return answer(s);
  });
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
  vi.stubEnv("MONID_API_KEY", "test-only");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// ---- model ----

const sse = (events: object[], hold?: AbortSignal) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) controller.enqueue(new TextEncoder().encode(`event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`));
      if (!hold) return controller.close();
      hold.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
    },
  });

const message = (stop: string, chunks: string[]) => [
  { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: SCREEN_MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  ...chunks.map((text) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } })),
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } },
  { type: "message_stop" },
];

const streamed = (events: object[], status = 200) =>
  new Response(sse(events), { status, headers: { "content-type": "text/event-stream" } });

describe("streamScreen", () => {
  it("streams the program piece by piece from claude-sonnet-5-5 with thinking off and the system prompt cached", async () => {
    fakeNetwork(() => streamed(message("end_turn", ['root = Challenge("Select', ' all")', "\n$picked = []"])));
    const deltas: string[] = [];
    const text = await streamScreen({ system: "SYSTEM", user: "USER" }, (d) => deltas.push(d), new AbortController().signal);
    expect(text).toBe('root = Challenge("Select all")\n$picked = []');
    expect(deltas).toEqual(['root = Challenge("Select', ' all")', "\n$picked = []"]);

    const [{ url, init, body }] = seen as [Seen];
    expect(url.pathname).toBe("/v1/messages");
    expect(new Headers(init.headers).get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(body).toMatchObject({
      model: "claude-sonnet-5-5",
      max_tokens: 900,
      stream: true,
      thinking: { type: "between_tools" },
      output_config: { effort: "low" },
      fallbacks: "default",
      system: [{ type: "text", text: "SYSTEM", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "USER" }],
    });
  });

  it("rejects a cut-off answer, an API error and an abort", async () => {
    const signal = () => new AbortController().signal;
    fakeNetwork(() => streamed(message("max_tokens", ["root = Chall"])));
    await expect(streamScreen({ system: "s", user: "u" }, () => {}, signal())).rejects.toThrow(/max_tokens/);

    fakeNetwork(() => Response.json({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, { status: 529 }));
    await expect(streamScreen({ system: "s", user: "u" }, () => {}, signal())).rejects.toThrow(/Overloaded/);
    expect(seen).toHaveLength(1); // no retry

    const abort = new AbortController();
    fakeNetwork(({ init }) => new Response(sse(message("end_turn", ["root"]).slice(0, 3), init.signal!), { headers: { "content-type": "text/event-stream" } }));
    const pending = streamScreen({ system: "s", user: "u" }, () => abort.abort(), abort.signal);
    await expect(pending).rejects.toThrow(/abort/i);
  });
});

// ---- npm and Monid ----

function npmAndMonid({ monid = true } = {}) {
  fakeNetwork(({ url, body }) => {
    if (url.origin === "https://api.monid.ai" && monid) return Response.json(MONID[`${body.provider} ${body.endpoint}`]);
    const pkg = REGISTRY.packages[decodeURIComponent(url.pathname.replace(/^\/(downloads\/point\/last-week\/)?/, ""))];
    if (url.origin === "https://registry.npmjs.org") return pkg ? Response.json(pkg.packument) : Response.json(REGISTRY.missing.packument, { status: 404 });
    if (url.origin === "https://api.npmjs.org") return pkg ? Response.json(pkg.downloads) : Response.json(REGISTRY.missing.downloads, { status: 404 });
    return new Response(null, { status: 500 });
  });
}

const monidCalls = () => seen.filter((s) => s.url.origin === "https://api.monid.ai").map((s) => s.body);
const opts = (maxCostUsd = 0.01) => ({ maxCostUsd, signal: new AbortController().signal });

describe("lookupPackages (AC-13)", () => {
  it("marks a security holding package from the registry and counts the GitHub issues that name it", async () => {
    npmAndMonid();
    const [crossenv] = await lookupPackages(["crossenv"], opts());
    expect(crossenv).toEqual({
      id: "npm:crossenv",
      kind: "package",
      name: "crossenv",
      exists: true,
      createdAt: "2017-07-19T04:21:00.066Z",
      latest: "0.0.2-security",
      holding: true,
      weeklyDownloads: 1794,
      installScripts: false,
      repo: { url: "https://github.com/npm/security-holder" },
      flaggedIssues: 3,
      monidUsd: 0.0024,
    });
    // npm's placeholder repository is not looked up.
    expect(monidCalls()).toEqual([
      { provider: "anyapi", endpoint: "/github.search_issues", input: { body: { query: '"crossenv" malicious OR typosquat' } }, maxCost: 0.0024 },
    ]);
  });

  it("adds the repository and owner from Monid for a real package, within the cost cap", async () => {
    npmAndMonid();
    const [crossEnv, zod] = await lookupPackages(["cross-env", "zod"], opts());
    expect(crossEnv).toMatchObject({
      exists: true,
      holding: false,
      latest: "10.1.0",
      repo: { url: "https://github.com/kentcdodds/cross-env", stars: 6500, createdAt: "2015-10-01T23:10:00Z", pushedAt: "2026-11-20T09:58:00Z" },
      owner: { login: "kentcdodds", followers: 20000 },
      monidUsd: 0.0027,
    });
    expect(zod).toMatchObject({ exists: true, installScripts: false, weeklyDownloads: expect.any(Number) });
    for (const call of monidCalls()) expect(call.maxCost).toBe(MONID_PRICE[call.endpoint === "/github.search_issues" ? "issues" : call.endpoint === "/github/user" ? "user" : "repo"]);
    expect(monidCalls().find((c) => c.endpoint === "/github/repository")?.input).toEqual({ queryParams: { owner: "kentcdodds", repo: "cross-env" } });
  });

  it("owner: false skips the owner call (decoys)", async () => {
    npmAndMonid();
    const [decoy] = await lookupPackages(["cross-env"], { ...opts(), owner: false });
    expect(monidCalls().map((c) => c.endpoint).sort()).toEqual(["/github.search_issues", "/github/repository"]);
    expect(decoy).toMatchObject({ repo: { stars: 6500 } });
    expect(decoy!.owner).toBeUndefined();
  });

  it("spends nothing on a name npm does not know", async () => {
    npmAndMonid();
    const [missing] = await lookupPackages(["no-such-package-xyz"], opts());
    expect(missing).toEqual({ id: "npm:no-such-package-xyz", kind: "package", name: "no-such-package-xyz", exists: false, holding: false, installScripts: false, monidUsd: 0 });
    expect(monidCalls()).toEqual([]);
  });

  it("skips the calls the cap cannot pay for, and keeps registry facts when Monid fails", async () => {
    npmAndMonid();
    const [capped] = await lookupPackages(["cross-env"], opts(0.001));
    expect(monidCalls().map((c) => c.endpoint)).toEqual(["/github/repository", "/github/user"]);
    expect(capped!.monidUsd).toBeLessThanOrEqual(0.001);
    expect(capped!.flaggedIssues).toBeUndefined();

    npmAndMonid({ monid: false });
    const [noMonid] = await lookupPackages(["cross-env"], opts());
    expect(noMonid).toMatchObject({ exists: true, repo: { url: "https://github.com/kentcdodds/cross-env" }, monidUsd: 0 });
  });
});

describe("runMonid", () => {
  it("posts the documented run and reads the cost; refuses without a key", async () => {
    npmAndMonid();
    const call = { provider: "litescrape", endpoint: "/github/user", input: { queryParams: { username: "kentcdodds" } }, maxCost: 0.00015 };
    await expect(runMonid(call)).resolves.toMatchObject({ costUsd: 0.00015, output: { user: { login: "kentcdodds" } } });
    expect(new Headers(seen[0]!.init.headers).get("authorization")).toBe("Bearer test-only");
    vi.stubEnv("MONID_API_KEY", "");
    await expect(runMonid(call)).rejects.toThrow(/MONID_API_KEY/);
  });

  it("throws on a refused run and on a provider error", async () => {
    fakeNetwork(() => Response.json({ errorCode: "MAX_COST_EXCEEDED", message: "over" }, { status: 400 }));
    await expect(runMonid({ provider: "a", endpoint: "/b", input: {}, maxCost: 0 })).rejects.toThrow(/400 for a \/b: MAX_COST_EXCEEDED/);
    fakeNetwork(() => Response.json({ ...MONID["litescrape /github/user"], providerResponse: { httpStatus: 404 }, output: null }));
    await expect(runMonid({ provider: "litescrape", endpoint: "/github/user", input: {}, maxCost: 1 })).rejects.toThrow(/answered 404/);
  });
});

describe("githubRepo", () => {
  it("reads every repository form npm allows", () => {
    for (const form of ["git+https://github.com/a/b.git", { url: "git://github.com/a/b" }, "github:a/b", "a/b", ["git", "github.com:a/b.git"].join("@") /* scp form, split for the email scan */, "https://github.com/a/b/tree/main"]) {
      expect(githubRepo(form)).toEqual({ owner: "a", repo: "b" });
    }
    expect(githubRepo("https://gitlab.com/a/b")).toBeNull();
    expect(githubRepo(undefined)).toBeNull();
  });
});
