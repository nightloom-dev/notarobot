// Outbound network only (no file system, no processes): the model stream, Monid runs and npm
// registry lookups. Keys come from the environment: ANTHROPIC_API_KEY, MONID_API_KEY.
// Written by stream D.
import type { PackageFact } from "../../core/src/index.ts";

/**
 * Streams one challenge screen from `claude-sonnet-5-5` (max_tokens 900, no retry). Calls `onDelta`
 * with each new piece of text and resolves with the whole program. Rejects on error or abort.
 */
export async function streamScreen(
  p: { system: string; user: string },
  onDelta: (text: string) => void,
  signal: AbortSignal,
): Promise<string> {
  throw new Error("not implemented: D");
}

/** One Monid call: `POST https://api.monid.ai/v1/run`. */
export type MonidCall = {
  provider: string;
  endpoint: string;
  input: { body?: unknown; queryParams?: Record<string, string>; pathParams?: Record<string, string> };
  /** Most Monid may charge for this call, in USD. */
  maxCost: number;
};

export async function runMonid(call: MonidCall): Promise<{ output: unknown; costUsd: number }> {
  throw new Error("not implemented: D");
}

/**
 * Registry facts (exists, created, latest, holding version, install scripts, weekly downloads) and
 * Monid GitHub facts (repository, owner, issues calling it malicious) per name. Monid spend per
 * package stays at or under `maxCostUsd` (INV-13).
 */
export async function lookupPackages(
  names: string[],
  opts: { maxCostUsd: number; signal: AbortSignal },
): Promise<PackageFact[]> {
  throw new Error("not implemented: D");
}
