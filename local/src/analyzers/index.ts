// Read-only dry runs that turn a risky command into Facts (SPEC §5). Only this module opens
// node:sqlite, and only on a temporary copy; files are read with stat and readdir only (INV-8).
// Written by stream B.
import type { AnalyzerName, Classified, Command, Facts } from "../../../packages/core/src/index.ts";
import type { lookupPackages } from "../../../packages/remote/src/index.ts";
import { gitBranch } from "./git-branch/index.ts";
import { gitClean } from "./git-clean/index.ts";
import { gitPush } from "./git-push/index.ts";
import { npmPublish } from "./npm-publish/index.ts";
import { rm } from "./rm/index.ts";
import { sqlite } from "./sqlite/index.ts";
import { gitReset } from "./git-reset/index.ts";

/** A command the hook could not pass on its own. */
export type AnalyzeInput = Extract<Classified, { kind: "check" | "unknown-danger" }>;

export type AnalyzeDeps = {
  /** packages/remote's lookup, or a stub in tests. */
  lookupPackages: typeof lookupPackages;
  now: () => Date;
  /** Aborts every git call, walk and network request of this analysis. */
  signal: AbortSignal;
  /** The Claude Code session's cwd: where the analysis runs when `command.cwd` is null. */
  sessionCwd: string;
};

/** What every analyzer returns; `analyze` adds analyzer, command, cwd and ms. */
export type Body = Omit<Facts, "analyzer" | "command" | "cwd" | "ms">;

/** What one analyzer needs besides the command. */
export type Ctx = { cwd: string; signal: AbortSignal; now: () => Date; lookupPackages: typeof lookupPackages; sessionCwd: string };

type Analyzer = (c: Command, ctx: Ctx) => Promise<Body>;

const notYet = (name: string): Analyzer => async () => {
  throw new Error(`${name}: no dry run yet`);
};

const ANALYZERS: Record<Exclude<AnalyzerName, "fallback">, Analyzer> = {
  "git-push": (c, ctx) => gitPush(c, ctx.cwd, ctx.signal),
  "git-reset": (c, ctx) => gitReset(c, ctx.cwd, ctx.signal),
  "git-branch": (c, ctx) => gitBranch(c, ctx.cwd, ctx.signal),
  "git-clean": (c, ctx) => gitClean(c, ctx.cwd, ctx.signal),
  sqlite: (c, ctx) => sqlite(c, ctx.cwd, ctx.signal),
  rm: (c, ctx) => rm(c, ctx),
  "npm-publish": (c, ctx) => npmPublish(c, ctx.cwd, ctx.signal),
  "npm-install": notYet("npm-install"),
};

/** Whole-analysis budgets (SPEC §8); each git call also has its own 5 s timeout in exec. */
const BUDGET_MS: Record<Exclude<AnalyzerName, "fallback">, number> = {
  "git-push": 8000,
  "git-reset": 8000,
  "git-branch": 8000,
  "git-clean": 8000,
  sqlite: 10_000,
  rm: 4000,
  "npm-publish": 8000,
  "npm-install": 8000,
};

/** What the human types back when there is no dry run: the last operand, else the whole command. */
export function targetOf(c: Command): string {
  const words = c.argv.slice(1).filter((w) => !w.startsWith("-") && w !== c.sub);
  return words.at(-1)?.replace(/^of=/, "") ?? c.raw;
}

function fallback(target: string): Body {
  return {
    facts: [{ id: "t1", kind: "text", label: "target", value: target }],
    sets: [],
    target: "",
    decoys: [],
    typeBack: "t1",
    notes: ["no-dry-run"],
    severity: "high",
    atRisk: 1,
  };
}

/** Rejects when `signal` aborts (budget spent or analysis cancelled). */
function until<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    p.then(resolve, reject);
  });
}

/**
 * Runs the analyzer for `c` within its budget (5 s git, 2 s walk, 10 s SQLite, 8 s npm and Monid).
 * Never throws: an error or an exceeded budget becomes a `fallback` Facts with the `no-dry-run` note.
 */
export async function analyze(c: AnalyzeInput, deps: AnalyzeDeps): Promise<Facts> {
  const t0 = performance.now();
  const cwd = c.command.cwd ?? deps.sessionCwd;
  const head = { command: c.command, cwd };
  if (c.kind === "check" && c.analyzer !== "fallback") {
    const signal = AbortSignal.any([deps.signal, AbortSignal.timeout(BUDGET_MS[c.analyzer])]);
    try {
      const body = await until(ANALYZERS[c.analyzer](c.command, { ...deps, cwd, signal }), signal);
      return { analyzer: c.analyzer, ...head, ...body, ms: Math.round(performance.now() - t0) };
    } catch {
      // falls through to the type-back challenge
    }
  }
  const target = c.kind === "unknown-danger" ? c.target : targetOf(c.command);
  return { analyzer: "fallback", ...head, ...fallback(target), ms: Math.round(performance.now() - t0) };
}
