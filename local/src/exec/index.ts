// The only process spawner (INV-1). Git runs only allowlisted read-only subcommands with
// GIT_TERMINAL_PROMPT=0, GIT_SSH_COMMAND="ssh -o BatchMode=yes", GIT_OPTIONAL_LOCKS=0, a timeout
// (default 5 s) and `-C <cwd>` (SPEC §5). Written by stream B.
import { execFile } from "node:child_process";

export const GIT_ENV = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
  GIT_OPTIONAL_LOCKS: "0",
};

const READ_ONLY = new Set([
  "rev-parse",
  "rev-list",
  "log",
  "for-each-ref",
  "ls-remote",
  "cat-file",
  "merge-base",
  "status",
  "diff",
  "ls-files",
  "check-ignore",
]);

/** True when `git <args>` only reads. Options that write a file or run a program are refused everywhere. */
export function readOnlyGit(args: string[]): boolean {
  const [sub = "", ...rest] = args;
  if (rest.some((a) => /^--(output|upload-pack|exec|receive-pack)(=|$)/.test(a))) return false;
  switch (sub) {
    case "clean": // only `clean -n`: a dry run, never with -f
      return (
        rest.some((a) => a === "-n" || a === "--dry-run" || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)) &&
        !rest.some((a) => a === "--force" || /^-[a-zA-Z]*f/.test(a) || a === "-i" || a === "--interactive")
      );
    case "config": // `config --get <key>` only
      return rest.length === 2 && rest[0] === "--get";
    case "symbolic-ref": // reading HEAD only: no delete, no second (new value) argument
      return !rest.some((a) => a === "-d" || a === "--delete" || a === "-m") && rest.filter((a) => !a.startsWith("-")).length <= 1;
    case "ls-remote":
      return !rest.includes("-u");
    default:
      return READ_ONLY.has(sub);
  }
}

type RunOpts = { cwd?: string; timeoutMs: number; signal?: AbortSignal; env: Record<string, string> };

function run(file: string, args: string[], o: RunOpts): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { cwd: o.cwd, env: { ...process.env, ...o.env }, timeout: o.timeoutMs, signal: o.signal, maxBuffer: 64 << 20, encoding: "utf8" },
      (err, stdout) => {
        if (!err) return resolve({ code: 0, stdout });
        if (typeof err.code === "number" && !err.killed && !err.signal) return resolve({ code: err.code, stdout });
        if (err.killed && !o.signal?.aborted) return reject(new Error(`${file} ${args.join(" ")} timed out after ${o.timeoutMs} ms`));
        reject(err);
      },
    );
  });
}

/**
 * Runs `git -C <cwd> <args>`. Throws before spawning when the subcommand is not on the read-only
 * allowlist (`push`, `fetch`, `reset`, `gc`, `update-ref`, `clean -f`… all throw).
 * Resolves with the exit code and stdout; a timeout kills the process and rejects.
 */
export async function git(
  cwd: string,
  args: string[],
  opts?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<{ code: number; stdout: string }> {
  if (!readOnlyGit(args)) throw new Error(`git ${args.join(" ")} is not on the read-only allowlist`);
  return run("git", ["-C", cwd, ...args], { timeoutMs: opts?.timeoutMs ?? 5000, signal: opts?.signal, env: GIT_ENV });
}

/** `npm pack --dry-run --json --ignore-scripts` in `dir`; resolves with the parsed JSON. No script runs. */
export async function npmPackDryRun(dir: string, opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<unknown> {
  const { code, stdout } = await run("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: dir,
    timeoutMs: opts?.timeoutMs ?? 8000,
    signal: opts?.signal,
    env: { npm_config_ignore_scripts: "true", npm_config_update_notifier: "false", npm_config_fund: "false" },
  });
  if (code !== 0) throw new Error(`npm pack --dry-run exited with ${code}`);
  return JSON.parse(stdout);
}

/**
 * The paths `find <args>` would delete: `-delete` becomes `-print0`. Refuses actions that run a
 * program or write a file (`-exec`, `-ok`, `-fprint`…). Default timeout 2 s (the walk budget).
 */
// ponytail: -delete also implies -depth, which turns -prune off; the dry run keeps -prune working.
export async function findDryRun(cwd: string, args: string[], opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<string[]> {
  if (!args.includes("-delete")) throw new Error("find without -delete");
  if (args.some((a) => /^-(exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(a))) throw new Error("find runs or writes something");
  const { stdout } = await run("find", args.map((a) => (a === "-delete" ? "-print0" : a)), {
    cwd,
    timeoutMs: opts?.timeoutMs ?? 2000,
    signal: opts?.signal,
    env: {},
  });
  return stdout.split("\0").filter(Boolean); // find exits 1 on an unreadable folder but still lists the rest
}
