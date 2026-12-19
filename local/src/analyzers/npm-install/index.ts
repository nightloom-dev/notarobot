// npm install|i|add <names>, pnpm add, yarn add, bun add (SPEC §5): registry and Monid facts per name
// through packages/remote's lookupPackages; dependencies already in the project's package.json are
// decoys (INV-8 allows that one read here). A name npm does not know gives context, not a challenge.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Command, flaggedPackage } from "../../../../packages/core/src/index.ts";
import type { Body, Ctx } from "../index.ts";

const VALUE_OPTS = new Set(["-w", "--workspace", "--prefix", "--registry", "--tag", "--filter", "-C", "--cwd", "--omit", "--install-strategy"]);
const NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
/** At most this many project dependencies are looked up as decoys (each may cost Monid calls). */
const DECOYS = 3;
/**
 * The lookups' share of the 8 s npm budget. Asked names and decoys are looked up side by side; decoys
 * not back in time are dropped, an asked name not back in time is the fallback (a live lookup of two
 * names took 4.6 s).
 */
const LOOKUP_MS = 6000;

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

async function lookup(ctx: Ctx, names: string[], deps: string[], maxCostUsd: number) {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(new Error(`the package lookup took over ${LOOKUP_MS / 1000} s`)), LOOKUP_MS);
  const signal = AbortSignal.any([ctx.signal, late.signal]);
  const timeUp = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  try {
    const [asked, installed] = await Promise.all([
      Promise.race([ctx.lookupPackages(names, { maxCostUsd, signal }), timeUp]),
      deps.length ? Promise.race([ctx.lookupPackages(deps, { maxCostUsd, signal, owner: false }), timeUp]).catch(() => []) : [],
    ]);
    return [...asked, ...installed];
  } finally {
    clearTimeout(timer);
  }
}

export async function npmInstall(c: Command, ctx: Ctx): Promise<Body> {
  const names = packageNames(c.argv);
  const deps = await projectDeps(ctx.cwd, names);
  const maxCostUsd = Number(process.env.MONID_MAX_COST_USD) || 0.01;
  const found = names.length ? await lookup(ctx, names, deps, maxCostUsd) : [];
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
