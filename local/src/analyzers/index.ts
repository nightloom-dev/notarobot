// Read-only dry runs that turn a risky command into Facts (SPEC §5). Only this module opens
// node:sqlite, and only on a temporary copy; files are read with stat and readdir only (INV-8).
// Written by stream B.
import { type AnalyzerName, type Classified, type Command, type Facts, targetOf } from "../../../packages/core/src/index.ts";
import type { lookupPackages } from "../../../packages/remote/src/index.ts";
import { gitBranch } from "./git-branch/index.ts";
import { gitClean } from "./git-clean/index.ts";
import { gitPush } from "./git-push/index.ts";
import { npmInstall } from "./npm-install/index.ts";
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

const ANALYZERS: Record<Exclude<AnalyzerName, "fallback">, Analyzer> = {
  "git-push": (c, ctx) => gitPush(c, ctx.cwd, ctx.signal),
  "git-reset": (c, ctx) => gitReset(c, ctx.cwd, ctx.signal),
  "git-branch": (c, ctx) => gitBranch(c, ctx.cwd, ctx.signal),
  "git-clean": (c, ctx) => gitClean(c, ctx.cwd, ctx.signal),
  sqlite: (c, ctx) => sqlite(c, ctx.cwd, ctx.signal),
  rm: (c, ctx) => rm(c, ctx),
  "npm-publish": (c, ctx) => npmPublish(c, ctx.cwd, ctx.signal),
  "npm-install": (c, ctx) => npmInstall(c, ctx),
};

/**
 * Whole-analysis budgets (SPEC §8: 5 s git, 2 s walk inside rm, 10 s SQLite, 8 s npm and Monid).
 * Measured on a scratch repo with about 26,000 commits and 79,000 files, a 500,000-row table and a 3,000-file
 * package: git-push 0.9 s, git-reset 0.4 s, git-clean 1.8 s, rm 0.4 s, sqlite 1.6 s, npm-publish 3.1 s.
 */
const BUDGET_MS: Record<Exclude<AnalyzerName, "fallback">, number> = {
  "git-push": 5000,
  "git-reset": 5000,
  "git-branch": 5000,
  "git-clean": 5000,
  sqlite: 10_000,
  rm: 5000,
  "npm-publish": 8000,
  "npm-install": 8000,
};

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
