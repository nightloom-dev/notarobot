// Package facts kept for 24 h in `<config dir>/packages.json` (NOTAROBOT_CONFIG_DIR, default
// ~/.config/notarobot), keyed by name, so a repeated install needs no registry or Monid call. Only
// public registry and GitHub facts are stored, never a key, and only facts the registry filled in
// (a creation date, or "not on npm"): a stub without them is never stored or served. Written to a
// temp file and renamed.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PackageFact } from "../../../../packages/core/src/index.ts";

const TTL_MS = 24 * 3_600_000;
type Entry = { at: number; fact: PackageFact };

const dir = () => process.env.NOTAROBOT_CONFIG_DIR || join(homedir(), ".config", "notarobot");

/** Where the cache lives; read at each call, so NOTAROBOT_CONFIG_DIR set later still counts. */
export const cacheFile = () => join(dir(), "packages.json");
const fromRegistry = (f: PackageFact | undefined) => !!f && (f.exists === false || typeof f.createdAt === "string");
const fresh = (e: Entry, now: number) => now >= e.at && now - e.at < TTL_MS && fromRegistry(e.fact);

async function load(): Promise<Record<string, Entry>> {
  try {
    return JSON.parse(await readFile(cacheFile(), "utf8"));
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
      for (const fact of facts.filter(fromRegistry)) out[fact.name] = { at: now, fact };
      await mkdir(dir(), { recursive: true });
      const tmp = `${cacheFile()}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(out), { mode: 0o600 });
      await rename(tmp, cacheFile());
    })
    .catch(() => {});
  return queue;
}
