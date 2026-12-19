// npm install|i|add <names>, pnpm add, yarn add, bun add (SPEC §5): registry and Monid facts per name
// through packages/remote's lookupPackages; dependencies already in the project's package.json are
// decoys (INV-8 allows that one read here). A name npm does not know gives context, not a challenge.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Command, PackageFact } from "../../../../packages/core/src/index.ts";
import type { Body, Ctx } from "../index.ts";

const VALUE_OPTS = new Set(["-w", "--workspace", "--prefix", "--registry", "--tag", "--filter", "-C", "--cwd", "--omit", "--install-strategy"]);
const NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const DAY = 86_400_000;
/** At most this many project dependencies are looked up as decoys (each may cost Monid calls). */
const DECOYS = 3;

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

/** Removed by npm (security holding version), younger than 30 days, or barely used with install scripts. */
export function flagged(p: PackageFact, now: Date): boolean {
  const young = p.createdAt !== undefined && now.getTime() - Date.parse(p.createdAt) <= 30 * DAY;
  const obscure = p.weeklyDownloads !== undefined && p.weeklyDownloads < 100 && p.installScripts;
  return p.exists && (p.holding || young || obscure);
}

export async function npmInstall(c: Command, ctx: Ctx): Promise<Body> {
  const names = packageNames(c.argv);
  const deps = await projectDeps(ctx.cwd, names);
  const maxCostUsd = Number(process.env.MONID_MAX_COST_USD) || 0.01;
  const found = names.length ? await ctx.lookupPackages([...names, ...deps], { maxCostUsd, signal: ctx.signal }) : [];
  const asked = found.filter((p) => names.includes(p.name));
  const groups = {
    flagged: asked.filter((p) => flagged(p, ctx.now())).sort((a, b) => Number(b.holding) - Number(a.holding)),
    fine: asked.filter((p) => p.exists && !flagged(p, ctx.now())),
    installed: found.filter((p) => deps.includes(p.name) && p.exists),
    missing: asked.filter((p) => !p.exists),
  };
  const sets = Object.entries(groups)
    .filter(([id, list]) => id === "flagged" || list.length > 0)
    .map(([id, list]) => ({ id, unit: "packages" as const, factIds: list.slice(0, 9).map((p) => p.id), total: list.length }));
  return {
    facts: Object.values(groups).flatMap((list) => list.slice(0, 9)),
    sets,
    target: "flagged",
    decoys: sets.filter((s) => s.id === "fine" || s.id === "installed").map((s) => s.id),
    notes: [],
    severity: "high",
    atRisk: groups.flagged.length,
  };
}
