// The only process spawner (INV-1). Git runs only allowlisted read-only subcommands with
// GIT_TERMINAL_PROMPT=0, GIT_SSH_COMMAND="ssh -o BatchMode=yes", GIT_OPTIONAL_LOCKS=0, a timeout
// (default 5 s) and `-C <cwd>` (SPEC §5). Written by stream B.

/**
 * Runs `git -C <cwd> <args>`. Throws before spawning when the subcommand is not on the read-only
 * allowlist (`push`, `fetch`, `reset`, `gc`, `update-ref`, `clean -f`… all throw).
 * Resolves with the exit code and stdout; a timeout kills the process and rejects.
 */
export async function git(
  cwd: string,
  args: string[],
  opts?: { timeoutMs?: number },
): Promise<{ code: number; stdout: string }> {
  throw new Error("not implemented: B");
}

/** `npm pack --dry-run --json --ignore-scripts` in `dir`; resolves with the parsed JSON. No script runs. */
export async function npmPackDryRun(dir: string): Promise<unknown> {
  throw new Error("not implemented: B");
}
