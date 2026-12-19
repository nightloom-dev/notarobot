// "Check a package" (SPEC §4.2): registry and Monid facts for up to 3 names, shaped like the
// npm-install analyzer's Facts so plan, lint and the screens treat them the same. Written by stream D.
import type { Facts, PackageFact } from "../../packages/core/src/index.ts";

const DAY_MS = 86_400_000;

/**
 * SPEC §5 `npm-install`: a security holding version, created in the last 30 days, or under 100
 * weekly downloads with install scripts. Unknown downloads do not flag.
 */
export function flagged(p: PackageFact, now: number): boolean {
  if (!p.exists) return false;
  const young = p.createdAt !== undefined && now - Date.parse(p.createdAt) <= 30 * DAY_MS;
  const quietWithScripts = p.installScripts && p.weeklyDownloads !== undefined && p.weeklyDownloads < 100;
  return p.holding || young || quietWithScripts;
}

/**
 * Flagged names are the target, the other names on npm the decoys; a name not on npm is context
 * only (SPEC §3). One flagged name with nothing beside it is typed back. Nothing flagged: atRisk 0.
 */
export function packageFacts(found: PackageFact[], now: number, ms: number): Facts {
  const facts = found.map((p, i) => ({ ...p, id: `p${i + 1}` }));
  const hit = facts.filter((p) => flagged(p, now));
  const rest = facts.filter((p) => p.exists && !hit.includes(p));
  const raw = `npm install ${found.map((p) => p.name).join(" ")}`;
  const typeBack = hit.length === 1 && rest.length === 0;
  return {
    analyzer: "npm-install",
    command: { raw, argv: raw.split(" "), verb: "npm", sub: "install", cwd: null, opaque: false },
    cwd: "/playground",
    facts: [...facts, ...(typeBack ? [{ id: "t1", kind: "text" as const, label: "target" as const, value: hit[0]!.name }] : [])],
    sets: [
      { id: "flagged", unit: "packages", factIds: hit.map((p) => p.id), total: hit.length },
      ...(rest.length ? [{ id: "existing", unit: "packages" as const, factIds: rest.map((p) => p.id), total: rest.length }] : []),
    ],
    target: "flagged",
    decoys: rest.length ? ["existing"] : [],
    ...(typeBack ? { typeBack: "t1" } : {}),
    notes: [],
    severity: "high",
    atRisk: hit.length,
    ms,
  };
}
