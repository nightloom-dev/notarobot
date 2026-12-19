// Package facts kept for 24 h in `<config dir>/packages.json` (NOTAROBOT_CONFIG_DIR, default
// ~/.config/notarobot), keyed by name, so a repeated install needs no registry or Monid call. Only
// public registry and GitHub facts are stored, never a key. Written to a temp file and renamed.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PackageFact } from "../../../../packages/core/src/index.ts";

const TTL_MS = 24 * 3_600_000;
type Entry = { at: number; fact: PackageFact };

const dir = () => process.env.NOTAROBOT_CONFIG_DIR || join(homedir(), ".config", "notarobot");
const file = () => join(dir(), "packages.json");

const fresh = (e: Entry, now: number) => now >= e.at && now - e.at < TTL_MS;

async function load(): Promise<Record<string, Entry>> {
  try {
    return JSON.parse(await readFile(file(), "utf8"));
  } catch {
    return {}; // no cache yet, or a broken one
  }
}

/** Fresh facts by name. */
export async function readCache(now: number): Promise<Map<string, PackageFact>> {
  return new Map(Object.entries(await load()).flatMap(([name, e]) => (fresh(e, now) ? [[name, e.fact] as const] : [])));
}

// ponytail: one writer at a time within the daemon; a second daemon on the same dir may drop entries, which only costs a lookup.
let queue = Promise.resolve();

/**
 * Adds `facts` (stamped `now`) and drops expired entries. Resolves once this and every earlier write
 * is on disk. Never throws: the cache is only a shortcut.
 */
export function writeCache(facts: PackageFact[], now: number): Promise<void> {
  queue = queue
    .then(async () => {
      const out = Object.fromEntries(Object.entries(await load()).filter(([, e]) => fresh(e, now)));
      for (const fact of facts) out[fact.name] = { at: now, fact };
      await mkdir(dir(), { recursive: true });
      const tmp = `${file()}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(out), { mode: 0o600 });
      await rename(tmp, file());
    })
    .catch(() => {});
  return queue;
}
