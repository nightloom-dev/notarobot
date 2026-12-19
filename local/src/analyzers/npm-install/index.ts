// npm install|i|add <names>, pnpm add, yarn add, bun add (SPEC §5): registry and Monid facts per name
// through packages/remote's lookupPackages; dependencies already in the project's package.json are
// decoys (INV-8 allows that one read here). A name npm does not know gives context, not a challenge.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Command, flaggedPackage, type PackageFact } from "../../../../packages/core/src/index.ts";
import type { Body, Ctx } from "../index.ts";
import { readCache, writeCache } from "./cache.ts";

const VALUE_OPTS = new Set(["-w", "--workspace", "--prefix", "--registry", "--tag", "--filter", "-C", "--cwd", "--omit", "--install-strategy"]);
const NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
/** At most this many project dependencies are looked up as decoys (each may cost Monid calls). */
const DECOYS = 3;
/** Asked names get the 8 s budget minus a margin; a Monid call still running at 7 s is cut, leaving registry facts. */
const ASK_MS = 7500;
const MONID_CUT_MS = 7000;
/** Decoys not back in 6 s are left out (each finishes in the background and fills the cache). */
const DECOY_MS = 6000;

/** Registry package names among the install arguments; paths, git, URL and `user/repo` specs are skipped. */
export function packageNames(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]!;
    if (VALUE_OPTS.has(a)) i++;
    if (a.startsWith("-")) continue;
    const spec = a.match(/^(?:@[^/@]+\/)?[^/@]+@npm:(.+)$/)?.[1] ?? a; // alias@npm:real
    if (/^[./~]|^[a-z+]+:/.test(spec) || (!spec.startsWith("@") && spec.includes("/"))) continue;
    const name = spec.startsWith("@") ? spec.split("@").slice(0, 2).join("@") : spec.split("@")[0]!;
    if (NAME.test(name)) out.push(name);
  }
  return [...new Set(out)];
}

/** Names in the project's dependencies, not counting the ones being installed. */
async function projectDeps(cwd: string, skip: string[]): Promise<string[]> {
  const text = await readFile(join(cwd, "package.json"), "utf8").catch(() => "{}");
  let pkg: Record<string, unknown> = {};
  try {
    pkg = JSON.parse(text);
  } catch {
    // an unreadable package.json gives no decoys
  }
  const names = ["dependencies", "devDependencies"].flatMap((k) => Object.keys((pkg[k] as object | undefined) ?? {}));
  return names.filter((n) => !skip.includes(n) && NAME.test(n)).slice(0, DECOYS);
}

/** Rejects (and aborts `signal`) after `ms`; setTimeout, so tests drive it with a fake clock. */
function deadline(ms: number) {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(new Error(`the package lookup took over ${ms / 1000} s`)), ms);
  const late = new Promise<never>((_, reject) => c.signal.addEventListener("abort", () => reject(c.signal.reason), { once: true }));
  late.catch(() => {});
  return { signal: c.signal, late, stop: () => clearTimeout(timer) };
}

type Opts = { maxCostUsd: number; signal: AbortSignal; owner?: boolean };

/** Cached facts at once, the rest from `lookupPackages`; complete answers go into the cache in the background. */
async function cached(ctx: Ctx, cache: Map<string, PackageFact>, names: string[], opts: Opts, now: number): Promise<PackageFact[]> {
  const missing = names.filter((n) => !cache.has(n));
  const got = missing.length ? await ctx.lookupPackages(missing, opts) : [];
  if (got.length && !opts.signal.aborted) void writeCache(got, now);
  const byName = new Map([...cache, ...got.map((p) => [p.name, p] as const)]);
  return names.map((n) => byName.get(n)!);
}

async function lookup(ctx: Ctx, names: string[], maxCostUsd: number): Promise<{ found: PackageFact[]; deps: string[] }> {
  const now = ctx.now().getTime();
  const cache = await readCache(now);
  const [ask, cut, decoy] = [deadline(ASK_MS), deadline(MONID_CUT_MS), deadline(DECOY_MS)];
  try {
    const asked = Promise.race([cached(ctx, cache, names, { maxCostUsd, signal: AbortSignal.any([ctx.signal, cut.signal]) }, now), ask.late]);
    asked.catch(() => {}); // awaited below; a late answer must not go unhandled while the decoys start
    const deps = await projectDeps(ctx.cwd, names);
    const decoys = deps.map((d) => Promise.race([cached(ctx, cache, [d], { maxCostUsd, signal: ctx.signal, owner: false }, now), decoy.late]).catch(() => []));
    const [found, ...more] = await Promise.all([asked, ...decoys]);
    return { found: [...found, ...more.flat()], deps };
  } finally {
    [ask, cut, decoy].forEach((d) => d.stop());
  }
}

export async function npmInstall(c: Command, ctx: Ctx): Promise<Body> {
  const names = packageNames(c.argv);
  const maxCostUsd = Number(process.env.MONID_MAX_COST_USD) || 0.01;
  const { found, deps } = names.length ? await lookup(ctx, names, maxCostUsd) : { found: [], deps: [] };
  const asked = found.filter((p) => names.includes(p.name));
  const flagged = (p: (typeof found)[number]) => flaggedPackage(p, ctx.now().getTime());
  const groups = {
    flagged: asked.filter(flagged).sort((a, b) => Number(b.holding) - Number(a.holding)),
    fine: asked.filter((p) => p.exists && !flagged(p)),
    installed: found.filter((p) => deps.includes(p.name) && p.exists),
    missing: asked.filter((p) => !p.exists),
  };
  const sets = Object.entries(groups)
    .filter(([id, list]) => id === "flagged" || list.length > 0)
    .map(([id, list]) => ({ id, unit: "packages" as const, factIds: list.slice(0, 9).map((p) => p.id), total: list.length }));
  // Type-back of the first flagged name, for when there are too few tiles (one name, no other packages).
  const text = groups.flagged[0] ? [{ id: "t1", kind: "text" as const, label: "target" as const, value: groups.flagged[0].name }] : [];
  return {
    facts: [...Object.values(groups).flatMap((list) => list.slice(0, 9)), ...text],
    sets,
    target: "flagged",
    decoys: sets.filter((s) => s.id === "fine" || s.id === "installed").map((s) => s.id),
    ...(text.length ? { typeBack: "t1" } : {}),
    notes: [],
    severity: "high",
    atRisk: groups.flagged.length,
  };
}
