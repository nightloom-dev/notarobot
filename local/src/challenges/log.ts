// log.jsonl in the config dir: one line per finished challenge (INV-10), read by `GET /api/log`.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { LogEntry, LogResponse } from "../../../packages/api/src/index.ts";

/** Appends one entry; the file is made 0600 (commands may hold secrets). */
export function appendLog(file: string, entry: LogEntry): void {
  appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

/**
 * Newest first, at most `limit` entries; totals over the whole file. `caught`: challenges with a
 * wrong answer that still ended allowed or denied. `saved`: target totals of denied and expired ones.
 */
export function readLog(file: string, limit = 50): LogResponse {
  const all: LogEntry[] = existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as LogEntry)
    : [];
  const saved: LogResponse["totals"]["saved"] = {};
  for (const e of all) if (e.saved) saved[e.saved.unit] = (saved[e.saved.unit] ?? 0) + e.saved.total;
  const asked = all.filter((e) => e.verdict !== "passed");
  return {
    entries: all.reverse().slice(0, limit),
    totals: {
      challenges: asked.length,
      caught: asked.filter((e) => !e.firstTry && (e.verdict === "allowed" || e.verdict === "denied")).length,
      saved,
    },
  };
}
