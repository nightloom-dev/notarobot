import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PackageFact, plan } from "../../../../packages/core/src/index.ts";
import { CONFIG_DIR, clearCache, factsOf, type Lookup, NOW, run, useDemo } from "../fixtures/kit.ts";
import { cacheFile, readCache, writeCache } from "./cache.ts";
import { packageNames } from "./index.ts";

const { shared, fresh } = useDemo();
afterEach(async () => {
  delete process.env.MONID_MAX_COST_USD;
  await clearCache(); // each test starts with no cached facts
});

const pkg = (name: string, extra: Partial<PackageFact> = {}): PackageFact => ({
  id: `npm:${name}`,
  kind: "package",
  name,
  exists: true,
  createdAt: "2019-03-01T00:00:00Z",
  latest: "1.0.0",
  holding: false,
  weeklyDownloads: 1_000_000,
  installScripts: false,
  monidUsd: 0.0027,
  ...extra,
});
/** Registry and Monid answers as recorded facts (packages/remote is tested on its own fixtures). */
const KNOWN: Record<string, PackageFact> = {
  crossenv: pkg("crossenv", { latest: "0.0.2-security", holding: true, weeklyDownloads: 40, flaggedIssues: 3, monidUsd: 0.0024 }),
  zod: pkg("zod"),
  express: pkg("express"),
  "cross-env": pkg("cross-env"),
  "fresh-pkg": pkg("fresh-pkg", { createdAt: new Date(NOW.getTime() - 5 * 86_400_000).toISOString() }),
  "tiny-hook": pkg("tiny-hook", { weeklyDownloads: 12, installScripts: true }),
};
function fake() {
  const calls: { names: string[]; maxCostUsd: number; owner?: boolean }[] = [];
  const lookup: Lookup = async (names, opts) => {
    calls.push({ names, maxCostUsd: opts.maxCostUsd, ...(opts.owner === false ? { owner: false } : {}) });
    return names.map((n) => KNOWN[n] ?? { id: `npm:${n}`, kind: "package", name: n, exists: false, holding: false, installScripts: false, monidUsd: 0 });
  };
  return { calls, lookup };
}

describe("npm install (AC-13)", () => {
  it("a holding-version package is flagged; zod is a decoy; project deps are decoys too", async () => {
    const d = fresh();
    writeFileSync(join(d.shop, "package.json"), JSON.stringify({ dependencies: { express: "^5", zod: "^4" } }));
    const { calls, lookup } = fake();
    const f = await run("npm-install", "npm install crossenv zod --save", d.shop, lookup);
    expect(calls).toEqual([
      { names: ["crossenv", "zod"], maxCostUsd: 0.01 },
      { names: ["express"], maxCostUsd: 0.01, owner: false },
    ]);
    expect(f.analyzer).toBe("npm-install");
    expect(f.atRisk).toBe(1);
    expect(factsOf(f, "flagged")).toMatchObject([{ id: "npm:crossenv", holding: true }]);
    expect(f.decoys).toEqual(["fine", "installed"]);
    expect(factsOf(f, "fine").map((p) => p.id)).toEqual(["npm:zod"]);
    expect(factsOf(f, "installed").map((p) => p.id)).toEqual(["npm:express"]);
    expect(new Set(f.facts.map((x) => x.id)).size).toBe(f.facts.length);
  });

  it("in the demo shop, crossenv sits next to cross-env, express and zod; alone it is typed back", async () => {
    const f = await run("npm-install", "npm install crossenv", shared.shop, fake().lookup);
    expect(factsOf(f, "flagged").map((p) => p.id)).toEqual(["npm:crossenv"]);
    expect(factsOf(f, "installed").map((p) => p.id)).toEqual(["npm:cross-env", "npm:express", "npm:zod"]);
    expect(plan(f).kinds).toEqual(["select-all"]);
    const alone = await run("npm-install", "npm install crossenv", shared.root, fake().lookup);
    expect(alone.facts.find((x) => x.id === alone.typeBack)).toEqual({ id: "t1", kind: "text", label: "target", value: "crossenv" });
    expect(plan(alone).kinds).toEqual(["type-back"]);
  });

  it("young packages and barely used ones with install scripts are flagged", async () => {
    const d = fresh();
    const f = await run("npm-install", "pnpm add fresh-pkg tiny-hook zod", d.shop, fake().lookup);
    expect(factsOf(f, "flagged").map((p) => p.id)).toEqual(["npm:fresh-pkg", "npm:tiny-hook"]);
  });

  it("a name npm does not know gives context only: nothing at risk, listed as missing", async () => {
    const d = fresh();
    const f = await run("npm-install", "npm i reactt-dom", d.shop, fake().lookup);
    expect(f.atRisk).toBe(0);
    expect(factsOf(f, "missing")).toMatchObject([{ name: "reactt-dom", exists: false }]);
  });

  it("passes the Monid cap from MONID_MAX_COST_USD; a failing lookup falls back", async () => {
    const d = fresh();
    process.env.MONID_MAX_COST_USD = "0.003";
    const { calls, lookup } = fake();
    await run("npm-install", "yarn add crossenv", d.shop, lookup);
    expect(calls[0]?.maxCostUsd).toBe(0.003);
    await clearCache();
    const down = await run("npm-install", "npm install crossenv", d.shop, async () => {
      throw new Error("registry answered 503");
    });
    expect(down.analyzer).toBe("fallback");
  });

  describe("a slow lookup (fake clock)", () => {
    afterEach(() => vi.useRealTimers());
    let started = 0;
    /** Answers after `ms(names)` on the fake clock, or rejects when the signal aborts first. */
    const slow = (ms: (names: string[]) => number): Lookup => (names, opts) =>
      new Promise((resolve, reject) => {
        started++;
        const t = setTimeout(() => resolve(fake().lookup(names, opts)), ms(names));
        opts.signal.addEventListener("abort", () => (clearTimeout(t), reject(opts.signal.reason)), { once: true });
      });
    /** Runs the analysis; once all 4 lookups (crossenv, 3 decoys) have started, moves the fake clock 100 ms at a time. Returns the facts and the fake time spent. */
    async function timed(lookup: Lookup) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      started = 0;
      let done: Awaited<ReturnType<typeof run>> | undefined;
      const facts = run("npm-install", "npm install crossenv", shared.shop, lookup).then((f) => (done = f));
      while (started < 4 && !done) await new Promise((r) => setImmediate(r)); // the cache and package.json reads are real I/O
      let spent = 0;
      while (!done && spent < 20_000) {
        await vi.advanceTimersByTimeAsync(100);
        spent += 100;
      }
      return { f: await facts, spent };
    }

    it("1 s for the asked name and 5 s per decoy: all facts, within the 8 s budget", async () => {
      const { f, spent } = await timed(slow((names) => (names.includes("crossenv") ? 1000 : 5000)));
      expect(f.analyzer).toBe("npm-install");
      expect(factsOf(f, "installed").map((p) => p.id)).toEqual(["npm:cross-env", "npm:express", "npm:zod"]);
      expect(spent).toBeLessThanOrEqual(5100);
    });

    it("a decoy later than 6 s is left out, not the analysis or the other decoys", async () => {
      const { f, spent } = await timed(slow((names) => (names.includes("crossenv") ? 1000 : names.includes("express") ? 9000 : 2000)));
      expect(f.analyzer).toBe("npm-install");
      expect(factsOf(f, "flagged").map((p) => p.id)).toEqual(["npm:crossenv"]);
      expect(factsOf(f, "installed").map((p) => p.id)).toEqual(["npm:cross-env", "npm:zod"]);
      expect(spent).toBeLessThanOrEqual(6100);
    });

    it("the asked name gets 7.5 s of the 8 s budget, then falls back", async () => {
      const ok = await timed(slow((names) => (names.includes("crossenv") ? 6800 : 1000)));
      expect(ok.f.analyzer).toBe("npm-install");
      expect(ok.spent).toBeLessThanOrEqual(6900);
      await clearCache();
      const late = await timed(slow(() => 9000));
      expect(late.f).toMatchObject({ analyzer: "fallback", notes: ["no-dry-run"] });
      expect(late.spent).toBeLessThanOrEqual(7600);
    });
  });

  it("facts are cached on disk for 24 h by name: a repeat run makes no lookup", async () => {
    const { calls, lookup } = fake();
    const first = await run("npm-install", "npm install crossenv", shared.shop, lookup);
    expect(calls.flatMap((c) => c.names).sort()).toEqual(["cross-env", "crossenv", "express", "zod"]);
    await writeCache([], NOW.getTime()); // the first run's writes are on disk
    const again = await run("npm-install", "npm install crossenv", shared.shop, lookup);
    expect(calls).toHaveLength(4);
    expect(again.facts).toEqual(first.facts);
    expect(readdirSync(CONFIG_DIR)).toEqual(["packages.json"]); // the temp file was renamed into place

    const file = join(CONFIG_DIR, "packages.json");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    expect(stored.crossenv).toMatchObject({ at: NOW.getTime(), fact: { id: "npm:crossenv", holding: true } });
    stored.crossenv.at = NOW.getTime() - 25 * 3_600_000;
    writeFileSync(file, JSON.stringify(stored));
    await run("npm-install", "npm install crossenv", shared.shop, lookup);
    expect(calls.slice(4)).toEqual([{ names: ["crossenv"], maxCostUsd: 0.01 }]);
  });

  it("the cache follows NOTAROBOT_CONFIG_DIR (never $HOME in tests) and keeps only facts the registry filled in", async () => {
    expect(cacheFile()).toBe(join(CONFIG_DIR, "packages.json"));
    expect(cacheFile().startsWith(join(homedir(), ".config"))).toBe(false);
    const other = mkdtempSync(join(tmpdir(), "nar-config-other-"));
    process.env.NOTAROBOT_CONFIG_DIR = other;
    try {
      const stub: PackageFact = { id: "npm:stub", kind: "package", name: "stub", exists: true, holding: false, installScripts: false, monidUsd: 0 };
      await writeCache([stub, KNOWN.zod!, { ...stub, id: "npm:gone", name: "gone", exists: false }], NOW.getTime());
      expect(Object.keys(JSON.parse(readFileSync(join(other, "packages.json"), "utf8"))).sort()).toEqual(["gone", "zod"]);
      writeFileSync(join(other, "packages.json"), JSON.stringify({ stub: { at: NOW.getTime(), fact: stub } })); // an old stub on disk
      expect([...(await readCache(NOW.getTime())).keys()]).toEqual([]);
    } finally {
      process.env.NOTAROBOT_CONFIG_DIR = CONFIG_DIR;
      rmSync(other, { recursive: true, force: true });
    }
  });

  it("packageNames keeps registry names and drops versions, paths, git and URLs", () => {
    expect(
      packageNames(["npm", "install", "-D", "zod@^4", "@types/node@24", "./local", "user/repo", "git+https://x.example.com/y.git", "a@npm:left-pad@1", "-w", "web", "crossenv"]),
    ).toEqual(["zod", "@types/node", "left-pad", "crossenv"]);
  });
});
