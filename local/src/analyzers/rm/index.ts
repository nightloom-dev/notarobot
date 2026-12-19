// rm -r / find … -delete (SPEC §5): every file that would go, split by whether git can bring it back.
// Inside a repo, git lists them (status for what git cannot restore, ls-files for tracked clean files),
// so a large tree needs no walk. Outside any repo the files are walked (5,000 entries, 2 s; past that the facts are `partial`). Files are
// only listed and stat'ed, never read (INV-8). Paths outside the project, `~` or `/` are a critical
// type-back of the path, with no walk.
import { glob, lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { Command, FileFact } from "../../../../packages/core/src/index.ts";
import { findDryRun } from "../../exec/index.ts";
import { byRisk, type Git, newWalk, rebuildName, sample, secret, statusOf, walk, withBytes } from "../files.ts";
import { repo } from "../git.ts";
import type { Body, Ctx } from "../index.ts";

/** The operands of `rm`: words after the flags, all words after `--`; `~` expanded. */
export function operands(argv: string[]): string[] {
  const out: string[] = [];
  let flags = true;
  for (const a of argv.slice(1)) {
    if (flags && a === "--") flags = false;
    else if (flags && a.startsWith("-") && a !== "-") continue;
    else out.push(a.replace(/^~(?=\/|$)/, homedir()));
  }
  return out;
}

const inside = (root: string, p: string) => {
  const rel = relative(root, p);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

async function targets(c: Command, cwd: string, signal: AbortSignal): Promise<string[]> {
  if (c.verb === "find") return (await findDryRun(cwd, c.argv.slice(1), { signal })).map((p) => resolve(cwd, p));
  const out: string[] = [];
  for (const op of operands(c.argv)) {
    if (!/[*?[]/.test(op)) out.push(resolve(cwd, op));
    else for await (const p of glob(op, { cwd })) out.push(resolve(cwd, p));
  }
  return out;
}

const fact = (path: string, git: Git, dir: boolean): FileFact => ({
  id: "",
  kind: "file",
  path,
  bytes: 0,
  git,
  secret: secret(path),
  dir,
  rebuildable: git === "ignored" && rebuildName(path),
});

export async function rm(c: Command, ctx: Ctx): Promise<Body> {
  const { cwd, signal, sessionCwd } = ctx;
  const all = await targets(c, cwd, signal);
  const text = { id: "t1", kind: "text", label: "path", value: relative(cwd, all[0] ?? cwd) || "." } as const;
  const danger = all.find((p) => p === "/" || p === homedir() || !inside(sessionCwd, p));
  if (danger) {
    return { facts: [{ ...text, value: danger }], sets: [], target: "", decoys: [], typeBack: "t1", notes: ["outside-project"], severity: "critical", atRisk: 1 };
  }
  const paths: { abs: string; dir: boolean }[] = [];
  for (const abs of all) {
    const st = await lstat(abs).catch(() => null); // rm -f skips what is not there
    if (st && !(c.verb === "find" && st.isDirectory())) paths.push({ abs, dir: st.isDirectory() }); // find -delete only removes empty folders
  }

  const r = repo(cwd, signal);
  const top = await r.run(["rev-parse", "--show-toplevel"]);
  const root = top.code === 0 ? top.stdout.trim() : null;
  const inRepo = root ? paths.filter((p) => inside(root, p.abs)) : [];
  const facts: FileFact[] = [];
  let clean = 0;
  if (root && inRepo.length > 0) {
    const specs = inRepo.map((p) => `:(literal)${relative(cwd, p.abs) || "."}`);
    const status = await statusOf(r, specs);
    for (const [p, git] of status.entries) facts.push(fact(relative(cwd, join(root, p.replace(/\/$/, ""))), git, p.endsWith("/")));
    const tracked = (await r.out(["ls-files", "-z", "--", ...specs])).split("\0").filter(Boolean);
    for (const p of tracked) {
      if (status.of(relative(root, join(cwd, p))) !== "clean") continue;
      clean++;
      if (clean <= 9) facts.push(fact(p, "clean", false));
    }
  }
  const w = newWalk();
  for (const p of paths.filter((x) => !root || !inside(root, x.abs))) {
    for (const e of await walk(p.abs, w)) facts.push(fact(relative(cwd, e.abs), "none", e.dir));
  }

  const lost = facts.filter((f) => f.git !== "clean" && !f.rebuildable).sort(byRisk);
  const kept = facts.filter((f) => f.git === "clean" || f.rebuildable).sort(byRisk);
  const keptTotal = kept.length - Math.min(clean, 9) + clean;
  const lostShown = await withBytes(cwd, sample(lost, "f", (f) => f.path));
  const keptShown = await withBytes(cwd, sample(kept, "k", (f) => f.path));
  return {
    facts: [...lostShown, ...keptShown, text],
    sets: [
      { id: "unrecoverable", unit: "files", factIds: lostShown.map((f) => f.id), total: lost.length },
      ...(keptShown.length ? [{ id: "recoverable", unit: "files" as const, factIds: keptShown.map((f) => f.id), total: keptTotal }] : []),
    ],
    target: "unrecoverable",
    decoys: keptShown.length ? ["recoverable"] : [],
    typeBack: "t1",
    // A capped walk: the totals are lower bounds, and what was not listed may be lost too.
    notes: w.capped ? ["partial"] : [],
    severity: "high",
    atRisk: w.capped ? Math.max(1, lost.length) : lost.length,
  };
}
