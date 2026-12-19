// File facts without reading contents (INV-8): names, sizes from lstat, git status, a bounded walk.
import { lstat, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import type { FileFact } from "../../../packages/core/src/index.ts";
import type { Repo } from "./git.ts";

/** Secret-looking names (SPEC §5). Flag only: contents are never read. */
export function secret(path: string): boolean {
  const b = basename(path.replace(/\/+$/, "")).toLowerCase();
  return (
    b === ".env" ||
    (b.startsWith(".env.") && b !== ".env.example") ||
    /\.(pem|key|p12)$/.test(b) ||
    /^(id_rsa|id_ed25519|credentials)/.test(b) ||
    b.includes("secret") ||
    b === ".npmrc" ||
    b === ".netrc"
  );
}

const REBUILT = new Set(["node_modules", "dist", "build", "out", ".next", ".nuxt", "coverage", ".cache", ".turbo", ".parcel-cache", "__pycache__", "target"]);

/** Build output or dependencies a build or install brings back. Only meaningful for ignored paths. */
export function rebuildName(path: string): boolean {
  return path.split("/").some((part) => REBUILT.has(part));
}

export type Git = FileFact["git"];

/**
 * Git status of every changed, untracked and ignored path under `pathspecs` (relative to the repo's
 * cwd), keyed by path relative to the repo root. Folders git reports as a whole (`node_modules/`) keep
 * their trailing slash. `of(path)` is the status of any path: listed, under a whole folder, else clean.
 */
export async function statusOf(r: Repo, pathspecs: string[]): Promise<{ entries: Map<string, Git>; of: (rootRel: string) => Git }> {
  const out = await r.out(["status", "--porcelain=v2", "-z", "--ignored=matching", "--untracked-files=all", "--", ...pathspecs]);
  const entries = new Map<string, Git>();
  const recs = out.split("\0");
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i]!;
    const words = rec.split(" ");
    if (rec.startsWith("1 ")) entries.set(words.slice(8).join(" "), "modified");
    else if (rec.startsWith("2 ")) {
      entries.set(words.slice(9).join(" "), "modified");
      i++; // the original path of a rename
    } else if (rec.startsWith("u ")) entries.set(words.slice(10).join(" "), "modified");
    else if (rec.startsWith("? ")) entries.set(rec.slice(2), "untracked");
    else if (rec.startsWith("! ")) entries.set(rec.slice(2), "ignored");
  }
  const wholeDirs = [...entries].filter(([p]) => p.endsWith("/"));
  const of = (p: string): Git => entries.get(p) ?? entries.get(`${p}/`) ?? wholeDirs.find(([d]) => p.startsWith(d))?.[1] ?? "clean";
  return { entries, of };
}

export type Entry = { abs: string; bytes: number; dir: boolean };

/** Walk limits (SPEC §5): at most 5,000 entries and 2 s; `capped` once either is hit. */
export type Walk = { left: number; deadline: number; capped: boolean };
export const newWalk = (now = Date.now(), entries = 5000): Walk => ({ left: entries, deadline: now + 2000, capped: false });

/** Total bytes under `abs`, stopping quietly at `cap` entries (a lower bound for huge folders). */
export async function du(abs: string, cap = 5000): Promise<number> {
  let bytes = 0;
  const stack = [abs];
  while (stack.length > 0 && cap > 0) {
    const dir = stack.pop()!;
    for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (--cap <= 0) break;
      const p = join(dir, d.name);
      if (d.isDirectory()) stack.push(p);
      else bytes += (await lstat(p).catch(() => null))?.size ?? 0;
    }
  }
  return bytes;
}

/** Files under `abs` (or `abs` itself), with sizes; past the walk limits it stops and sets `w.capped`. */
export async function walk(abs: string, w: Walk): Promise<Entry[]> {
  if (--w.left < 0 || Date.now() > w.deadline) {
    w.capped = true;
    return [];
  }
  const st = await lstat(abs);
  if (!st.isDirectory()) return [{ abs, bytes: st.size, dir: false }];
  const out: Entry[] = [];
  for (const d of await readdir(abs)) {
    if (w.capped) break;
    out.push(...(await walk(join(abs, d), w)));
  }
  return out;
}

/** Sizes for the facts on screen only (a folder: a capped `du`); `base` is what their paths are relative to. */
export function withBytes(base: string, facts: FileFact[]): Promise<FileFact[]> {
  return Promise.all(
    facts.map(async (f) => {
      const abs = join(base, f.path);
      const bytes = f.dir ? await du(abs) : ((await lstat(abs).catch(() => null))?.size ?? 0);
      return { ...f, bytes };
    }),
  );
}

/** Order for samples: secrets first, then what git cannot bring back, then the rest. */
const RANK: Record<Git, number> = { modified: 1, untracked: 2, ignored: 3, none: 4, clean: 5 };
export const byRisk = (a: FileFact, b: FileFact) =>
  Number(b.secret) - Number(a.secret) || Number(a.rebuildable) - Number(b.rebuildable) || RANK[a.git] - RANK[b.git] || a.path.localeCompare(b.path);

/** At most 9 facts without repeats (by `key`), renumbered `<prefix>1…`. */
export function sample<T extends { id: string }>(list: T[], prefix: string, key: (f: T) => string): T[] {
  const seen = new Set<string>();
  return list
    .filter((f) => !seen.has(key(f)) && !!seen.add(key(f)))
    .slice(0, 9)
    .map((f, i) => ({ ...f, id: `${prefix}${i + 1}` }));
}
