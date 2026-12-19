import type { AnalyzerName } from "../command.ts";
import type { Answer, AnswerKey, Check, Kind, Plan, ScreenChoice } from "../challenge.ts";
import type { Facts, FactSet, PackageFact } from "../facts.ts";

/** Kinds each analyzer allows, best first (SPEC §5 "Kinds allowed"). */
const KINDS: Record<AnalyzerName, Kind[]> = {
  "git-push": ["select-all", "type-number"],
  "git-reset": ["select-all", "type-number"],
  "git-branch": ["select-all", "type-back"],
  "git-clean": ["select-all", "type-number"],
  sqlite: ["type-number", "select-all", "type-back"],
  rm: ["select-all", "type-number"],
  "npm-publish": ["select-all"],
  "npm-install": ["select-all"],
  fallback: ["type-back"],
};

const DAY_MS = 86_400_000;

/**
 * The npm-install target rule (SPEC §5), shared by the analyzer and the playground server: a package
 * npm knows that is a security holding version, was created in the 30 days before `now` (ms), or has
 * install scripts with under 100 weekly downloads. Unknown downloads do not flag.
 */
export function flaggedPackage(p: PackageFact, now: number): boolean {
  if (!p.exists) return false;
  const young = p.createdAt !== undefined && now - Date.parse(p.createdAt) <= 30 * DAY_MS;
  const quietWithScripts = p.installScripts && p.weeklyDownloads !== undefined && p.weeklyDownloads < 100;
  return p.holding || young || quietWithScripts;
}

const set = (facts: Facts, id: string): FactSet | undefined => facts.sets.find((s) => s.id === id);

/**
 * Allowed kinds and the required tile mix, from the facts alone (SPEC §7.2). Only `type-back` when
 * there is no honest dry run: the fallback analyzer, a `no-dry-run` or `remote-moved` note, or a
 * critical severity (paths outside the project). Dropped tables are typed back before counted.
 * A kind is kept only if the facts can carry it: tiles need at least 2 facts with 1 target,
 * a number needs a target total that is exact (no `partial` note), type-back needs `facts.typeBack`.
 */
export function plan(facts: Facts): Plan {
  const target = set(facts, facts.target);
  const decoys = facts.decoys.filter((id) => set(facts, id));
  const targetIds = target?.factIds ?? [];
  const decoyIds = decoys.flatMap((id) => set(facts, id)!.factIds);
  const honest = facts.analyzer === "fallback" || facts.severity === "critical" ||
    facts.notes.some((n) => n === "no-dry-run" || n === "remote-moved");
  let kinds = honest ? (["type-back"] as Kind[]) : KINDS[facts.analyzer];
  if (target?.unit === "tables") kinds = ["type-back", ...kinds.filter((k) => k !== "type-back")];
  kinds = kinds.filter((k) =>
    k === "type-back" ? facts.typeBack !== undefined
    : k === "type-number" ? (target?.total ?? 0) > 0 && !facts.notes.includes("partial")
    : targetIds.length > 0 && targetIds.length + decoyIds.length >= 2,
  );
  // ponytail: nothing feasible is an analyzer bug; the type-back of the default screen then fails lint loudly.
  if (!kinds.length) kinds = facts.typeBack !== undefined ? ["type-back"] : ["type-number"];
  return {
    kinds,
    target: facts.target,
    decoys,
    minTarget: Math.min(targetIds.length, 3),
    minDecoys: Math.min(decoyIds.length, 2),
    ...(kinds.includes("type-back") && facts.typeBack !== undefined ? { typeBack: facts.typeBack } : {}),
  };
}

/** The correct answer for what the screen asks. Takes no model text (INV-2). Throws on unknown ids. */
export function answerKey(facts: Facts, plan: Plan, choice: ScreenChoice): AnswerKey {
  if (!plan.kinds.includes(choice.kind)) throw new Error(`kind ${choice.kind} is not in the plan`);
  if (choice.kind === "select-all") {
    const target = new Set(set(facts, plan.target)?.factIds);
    return { kind: "select-all", ids: choice.tiles.filter((id) => target.has(id)) };
  }
  if (choice.kind === "type-number") {
    const s = set(facts, choice.set);
    if (!s) throw new Error(`unknown set ${choice.set}`);
    return { kind: "type-number", value: s.total };
  }
  const f = facts.facts.find((x) => x.id === choice.fact);
  if (f?.kind !== "text") throw new Error(`unknown text fact ${choice.fact}`);
  return { kind: "type-back", text: f.value };
}

/**
 * Checks one answer. Select-all must equal the key exactly; a number matches after removing
 * separators (`1,284` = `1284`); text matches after trimming. `elapsedMs < minMs` is `too-fast`.
 * Stop is not an answer to check: the caller handles `{ stop: true }` before calling this; an
 * answer of the wrong shape (Stop included) is simply wrong.
 */
export function check(key: AnswerKey, answer: Answer, elapsedMs: number, minMs: number): Check {
  const no = (why: Exclude<Check, { ok: true }>["why"], missed: string[] = [], extra: string[] = []): Check => ({
    ok: false,
    why,
    missed,
    extra,
  });
  if (elapsedMs < minMs) return no("too-fast");
  if (key.kind === "select-all") {
    const picked = new Set("picked" in answer ? answer.picked : []);
    const missed = key.ids.filter((id) => !picked.has(id));
    const extra = [...picked].filter((id) => !key.ids.includes(id));
    return missed.length ? no("missed", missed, extra) : extra.length ? no("extra", [], extra) : { ok: true };
  }
  const typed = "typed" in answer ? answer.typed.trim() : "";
  if (key.kind === "type-number") {
    const digits = typed.replace(/[\s,._'\u00a0\u202f]/g, "");
    return /^\d+$/.test(digits) && Number(digits) === key.value ? { ok: true } : no("number");
  }
  return typed === key.text ? { ok: true } : no("text");
}

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * Fills the placeholders of a model-written consequence: `{n:<set>}` (the set total, `1,284`),
 * `{who:<set>}` (the first name of the set's commit author; "2 people" once there are two or more), `{what:<set>}`
 * (the unit, singular when the total is 1). A placeholder with an unknown set is left as written.
 */
export function fill(template: string, facts: Facts): string {
  return template.replace(/\{(n|who|what):([^}]+)\}/g, (all, kind: string, id: string) => {
    const s = set(facts, id);
    if (!s) return all;
    if (kind === "n") return group(s.total);
    if (kind === "what") return s.total === 1 ? s.unit.slice(0, -1) : s.unit;
    const names: string[] = [];
    for (const fid of s.factIds) {
      const f = facts.facts.find((x) => x.id === fid);
      const first = f?.kind === "commit" ? f.author.trim().split(/\s+/)[0] : undefined;
      if (first && !names.includes(first)) names.push(first);
    }
    return names.length === 0 ? "someone" : names.length === 1 ? names[0]! : `${names.length} people`;
  });
}
