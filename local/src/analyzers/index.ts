// Read-only dry runs that turn a risky command into Facts (SPEC §5). Only this module opens
// node:sqlite, and only on a temporary copy; files are read with stat and readdir only (INV-8).
// Written by stream B.
import type { Classified, Facts } from "../../../packages/core/src/index.ts";
import type { lookupPackages } from "../../../packages/remote/src/index.ts";

/** A command the hook could not pass on its own. */
export type AnalyzeInput = Extract<Classified, { kind: "check" | "unknown-danger" }>;

export type AnalyzeDeps = {
  /** packages/remote's lookup, or a stub in tests. */
  lookupPackages: typeof lookupPackages;
  now: () => Date;
  /** Aborts every git call, walk and network request of this analysis. */
  signal: AbortSignal;
};

/**
 * Runs the analyzer for `c` within its budget (5 s git, 2 s walk, 10 s SQLite, 8 s npm and Monid).
 * Never throws: an error or an exceeded budget becomes a `fallback` Facts with the `no-dry-run` note.
 */
export async function analyze(c: AnalyzeInput, deps: AnalyzeDeps): Promise<Facts> {
  throw new Error("not implemented: B");
}
