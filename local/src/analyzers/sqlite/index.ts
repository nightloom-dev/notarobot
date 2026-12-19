// sqlite3 <file> "<sql>" (SPEC §5, U7): checks the command, then a worker thread copies the database
// into a temp dir through a read-only connection and dry-runs the SQL on the copy (copy.ts). The temp
// dir is removed whatever happens; the budget terminates the worker.
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import type { Command } from "../../../../packages/core/src/index.ts";
import type { Body } from "../index.ts";

const VALUE_OPTS = new Set(["-separator", "-newline", "-nullvalue", "-vfs", "-mmap", "-maxsize", "-lookaside", "-pagecache", "-heap", "-escape"]);
const MAX_BYTES = 200 * 1024 * 1024;
const NOTHING: Body = { facts: [], sets: [], target: "affected", decoys: [], notes: [], severity: "high", atRisk: 0 };

/** `sqlite3 [options] FILE [SQL…]`: the file, the SQL arguments joined, and `-readonly`. */
export function parseSqlite3(argv: string[]): { file: string | null; sql: string; readonly: boolean } {
  const pos: string[] = [];
  let readonly = false;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!.replace(/^--/, "-");
    if (a === "-cmd" || a === "-init") throw new Error(`sqlite3 ${a} runs more commands`);
    if (VALUE_OPTS.has(a)) i++;
    else if (a === "-readonly") readonly = true;
    else if (!a.startsWith("-")) pos.push(argv[i]!);
  }
  return { file: pos[0] ?? null, sql: pos.slice(1).join(";\n"), readonly };
}

export async function sqlite(c: Command, cwd: string, signal: AbortSignal): Promise<Body> {
  if (c.opaque) throw new Error("SQL from a heredoc: no dry run");
  const p = parseSqlite3(c.argv);
  if (p.readonly || !p.file || p.file === ":memory:") return NOTHING;
  if (!p.sql.trim()) throw new Error("SQL from stdin: no dry run");
  if (/^\s*\./m.test(p.sql)) throw new Error("dot-commands: no dry run");
  if (/\b(ATTACH|DETACH|VACUUM)\b/i.test(p.sql)) throw new Error("ATTACH or VACUUM: no dry run");
  const path = resolve(cwd, p.file);
  const st = await stat(path).catch(() => null);
  if (!st) return NOTHING; // sqlite3 would create an empty database
  if (st.size > MAX_BYTES) throw new Error("database over 200 MB: no copy");

  const dir = await mkdtemp(join(tmpdir(), "notarobot-sqlite-"));
  try {
    return await inWorker({ path, copy: join(dir, "copy.db"), sql: p.sql }, signal);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Runs `onCopy` on a worker thread, so a long statement neither blocks the daemon nor outlives the budget. */
function inWorker(data: { path: string; copy: string; sql: string }, signal: AbortSignal): Promise<Body> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: data });
    const stop = () => void worker.terminate().then(() => reject(signal.reason));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    worker.once("message", (m: { body?: Body; error?: string }) => (m.body ? resolve(m.body) : reject(new Error(m.error))));
    worker.once("error", reject);
    worker.once("exit", (code) => {
      signal.removeEventListener("abort", stop);
      reject(new Error(`the SQLite worker exited with ${code}`)); // no-op once settled
    });
  });
}
