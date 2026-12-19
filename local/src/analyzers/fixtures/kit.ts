// Test kit for the analyzer tests: Command values without the core parser, deps with a fake
// package lookup, and demo repos (one shared for reading, copies for tests that change them).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach } from "vitest";
import { copyDemo, type Demo, makeDemo } from "../../../../demo/make-demo.ts";
import type { AnalyzerName, Command, Facts, PackageFact } from "../../../../packages/core/src/index.ts";
import { analyze } from "../index.ts";
import { writeCache } from "../npm-install/cache.ts";

export const NOW = new Date("2026-12-19T12:00:00Z");

/** A config dir of the test file's own, so the package cache never touches ~/.config/notarobot. */
export const CONFIG_DIR = mkdtempSync(join(tmpdir(), "nar-config-"));
process.env.NOTAROBOT_CONFIG_DIR = CONFIG_DIR;
/** Waits for the package cache writes still in flight, then removes the cache. */
export async function clearCache() {
  await writeCache([], NOW.getTime());
  rmSync(join(CONFIG_DIR, "packages.json"), { force: true });
}
afterAll(async () => {
  await clearCache();
  rmSync(CONFIG_DIR, { recursive: true, force: true });
});

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
/** Git in a test repo (tests may write; analyzers may not). */
export const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { env: ENV, encoding: "utf8" }).trim();

/** A Command as the core parser would give it, from words split on spaces (or given). */
export function cmd(raw: string | string[], cwd: string | null): Command {
  const argv = typeof raw === "string" ? raw.split(" ") : raw;
  let sub: string | undefined;
  if (argv[0] === "git") sub = argv.slice(1).find((w, i, a) => !w.startsWith("-") && a[i - 1] !== "-C");
  else if (["npm", "pnpm", "yarn", "bun"].includes(argv[0]!)) sub = argv[1];
  return { raw: argv.join(" "), argv, verb: argv[0]!, sub, cwd, opaque: false };
}

export type Lookup = (names: string[], opts: { maxCostUsd: number; signal: AbortSignal; owner?: boolean }) => Promise<PackageFact[]>;

export function run(analyzer: AnalyzerName, raw: string | string[], cwd: string, lookup?: Lookup): Promise<Facts> {
  return analyze(
    { kind: "check", analyzer, command: cmd(raw, cwd), also: [] },
    {
      lookupPackages: async (names, opts) => (lookup ? lookup(names, opts) : []),
      now: () => NOW,
      signal: new AbortController().signal,
      sessionCwd: cwd,
    },
  );
}

/** The demo shared by tests that only read, and `fresh()` copies for tests that change it. */
export function useDemo(): { shared: Demo; fresh: () => Demo } {
  const shared = makeDemo({ now: NOW });
  const copies: Demo[] = [];
  afterEach(() => copies.splice(0).forEach((d) => rmSync(d.root, { recursive: true, force: true })));
  afterAll(() => rmSync(shared.root, { recursive: true, force: true }));
  return {
    shared,
    fresh: () => {
      const d = copyDemo(shared);
      copies.push(d);
      return d;
    },
  };
}

export const setOf = (f: Facts, id: string) => f.sets.find((s) => s.id === id);
/** The facts of a set, in its order. */
export const factsOf = (f: Facts, id: string) => (setOf(f, id)?.factIds ?? []).map((fid) => f.facts.find((x) => x.id === fid)!);
