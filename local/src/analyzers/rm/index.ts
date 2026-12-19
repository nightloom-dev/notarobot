// rm -r / find … -delete (SPEC §5): every file that would go, split by whether git can bring it back.
// Files are only stat'ed and listed, never read (INV-8). Paths outside the project, `~` or `/` are a
// critical type-back of the path, with no walk.
import { glob, lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import type { Command, FileFact } from "../../../../packages/core/src/index.ts";
import { findDryRun } from "../../exec/index.ts";
import { byRisk, type Entry, type Git, newWalk, rebuildName, sample, secret, statusOf, walk } from "../files.ts";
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

export async function rm(c: Command, ctx: Ctx): Promise<Body> {
  const { cwd, signal, sessionCwd } = ctx;
  const paths = await targets(c, cwd, signal);
  const shown = paths[0] ?? cwd;
  const text = { id: "t1", kind: "text", label: "path", value: relative(cwd, shown) || "." } as const;
  const danger = paths.find((p) => p === "/" || p === homedir() || !inside(sessionCwd, p));
  if (danger) {
    return { facts: [{ ...text, value: danger }], sets: [], target: "", decoys: [], typeBack: "t1", notes: ["outside-project"], severity: "critical", atRisk: 1 };
  }

  const r = repo(cwd, signal);
  const top = await r.run(["rev-parse", "--show-toplevel"]);
  const root = top.code === 0 ? top.stdout.trim() : null;
  const inRepo = root ? paths.filter((p) => inside(root, p)).map((p) => `:(literal)${relative(cwd, p) || "."}`) : [];
  const status = inRepo.length ? await statusOf(r, inRepo) : () => "none" as Git;
  const gitOf = (abs: string): Git => (root && inside(root, abs) ? status(relative(root, abs)) : "none");

  const w = newWalk();
  const entries: Entry[] = [];
  for (const p of paths) {
    const st = await lstat(p).catch(() => null);
    if (!st) continue; // rm -f skips what is not there
    if (c.verb === "find" && st.isDirectory()) continue; // find -delete only removes empty folders
    signal.throwIfAborted();
    entries.push(...(await walk(p, w, (dir) => gitOf(dir) === "ignored")));
  }

  const facts = entries.map((e, i): FileFact => {
    const git = gitOf(e.abs);
    const path = relative(cwd, e.abs);
    return { id: `f${i + 1}`, kind: "file", path, bytes: e.bytes, git, secret: secret(path), dir: e.dir, rebuildable: git === "ignored" && rebuildName(path) };
  });
  const lost = facts.filter((f) => f.git !== "clean" && !f.rebuildable).sort(byRisk);
  const kept = facts.filter((f) => f.git === "clean" || f.rebuildable).sort(byRisk);
  const lostShown = sample(lost, "f", (f) => f.path);
  const keptShown = sample(kept, "k", (f) => f.path);
  return {
    facts: [...lostShown, ...keptShown, text],
    sets: [
      { id: "unrecoverable", unit: "files", factIds: lostShown.map((f) => f.id), total: lost.length },
      ...(kept.length ? [{ id: "recoverable", unit: "files" as const, factIds: keptShown.map((f) => f.id), total: kept.length }] : []),
    ],
    target: "unrecoverable",
    decoys: kept.length ? ["recoverable"] : [],
    typeBack: "t1",
    notes: [],
    severity: "high",
    atRisk: lost.length,
  };
}
