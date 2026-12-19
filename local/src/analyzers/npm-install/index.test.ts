import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PackageFact, plan } from "../../../../packages/core/src/index.ts";
import { factsOf, type Lookup, NOW, run, useDemo } from "../fixtures/kit.ts";
import { packageNames } from "./index.ts";

const { shared, fresh } = useDemo();
afterEach(() => delete process.env.MONID_MAX_COST_USD);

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
    const down = await run("npm-install", "npm install crossenv", d.shop, async () => {
      throw new Error("registry answered 503");
    });
    expect(down.analyzer).toBe("fallback");
  });

  describe("a slow lookup (fake clock)", () => {
    afterEach(() => vi.useRealTimers());
    let asked = false;
    /** Answers after `ms(names)` on the fake clock, or rejects when the signal aborts first. */
    const slow = (ms: (names: string[]) => number): Lookup => (names, opts) =>
      new Promise((resolve, reject) => {
        asked = true;
        const t = setTimeout(() => resolve(fake().lookup(names, opts)), ms(names));
        opts.signal.addEventListener("abort", () => (clearTimeout(t), reject(opts.signal.reason)), { once: true });
      });
    /** Runs the analysis; from the first lookup on, moves the fake clock 100 ms at a time. Returns the facts and the fake time spent. */
    async function timed(lookup: Lookup) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      asked = false;
      let done: Awaited<ReturnType<typeof run>> | undefined;
      const facts = run("npm-install", "npm install crossenv", shared.shop, lookup).then((f) => (done = f));
      while (!asked && !done) await new Promise((r) => setImmediate(r)); // the package.json read is real I/O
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

    it("decoys later than 6 s are dropped, not the analysis", async () => {
      const { f, spent } = await timed(slow((names) => (names.includes("crossenv") ? 1000 : 9000)));
      expect(f.analyzer).toBe("npm-install");
      expect(factsOf(f, "flagged").map((p) => p.id)).toEqual(["npm:crossenv"]);
      expect(f.sets.map((x) => x.id)).toEqual(["flagged"]);
      expect(spent).toBeLessThanOrEqual(6100);
    });

    it("the asked name later than 6 s is the fallback", async () => {
      const { f, spent } = await timed(slow(() => 9000));
      expect(f).toMatchObject({ analyzer: "fallback", notes: ["no-dry-run"] });
      expect(spent).toBeLessThanOrEqual(6100);
    });
  });

  it("packageNames keeps registry names and drops versions, paths, git and URLs", () => {
    expect(
      packageNames(["npm", "install", "-D", "zod@^4", "@types/node@24", "./local", "user/repo", "git+https://x.example.com/y.git", "a@npm:left-pad@1", "-w", "web", "crossenv"]),
    ).toEqual(["zod", "@types/node", "left-pad", "crossenv"]);
  });
});
