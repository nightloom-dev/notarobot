// git reset --hard, checkout -- <paths>, restore <paths>, stash drop / clear (SPEC §5): the
// uncommitted changes and commits that would be lost; untracked files (reset leaves them) are decoys.
import { lstat } from "node:fs/promises";
import { join, relative } from "node:path";
import type { Command, CommitFact, FileFact, NoteCode } from "../../../../packages/core/src/index.ts";
import { byRisk, sample, secret } from "../files.ts";
import { commits, type Repo, repo, subArgs } from "../git.ts";
import type { Body } from "../index.ts";

/** Each changed path of `diff --numstat`, relative to the repo root. */
async function changed(r: Repo, args: string[]): Promise<string[]> {
  const out = await r.out(["diff", "--numstat", "--no-renames", "-z", ...args]);
  return out.split("\0").filter(Boolean).map((rec) => rec.split("\t").slice(2).join("\t"));
}

async function fileFacts(root: string, cwd: string, paths: string[], git: FileFact["git"], prefix: string): Promise<FileFact[]> {
  const facts = await Promise.all(
    paths.map(async (p, i): Promise<FileFact> => {
      const st = await lstat(join(root, p)).catch(() => null);
      return { id: `${prefix}${i + 1}`, kind: "file", path: relative(cwd, join(root, p)), bytes: st?.size ?? 0, git, secret: secret(p), dir: false, rebuildable: false };
    }),
  );
  return facts.sort(byRisk);
}

/** What the command overwrites: `diff` arguments, and the rev whose commits HEAD would leave. */
function plan(c: Command, args: string[]): { diff: string[]; resetTo: string | null } {
  const ops = args.filter((a) => !a.startsWith("-"));
  const dash = args.indexOf("--");
  if (c.sub === "reset") return { diff: ["HEAD", "--"], resetTo: ops[0] ?? null };
  if (c.sub === "checkout") {
    const before = dash < 0 ? [] : args.slice(0, dash).filter((a) => !a.startsWith("-"));
    const paths = dash < 0 ? ops : args.slice(dash + 1);
    return { diff: [...before.slice(0, 1), "--", ...paths], resetTo: null };
  }
  // restore: the worktree from the index, or from --source (and the index too with --staged)
  let source: string | null = null;
  const paths: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "-s" || a === "--source") source = args[++i] ?? null;
    else if (a.startsWith("--source=")) source = a.slice(9);
    else if (!a.startsWith("-")) paths.push(a);
  }
  const staged = args.some((a) => a === "--staged" || a === "-S" || /^-[a-zA-Z]*S/.test(a));
  const from = source ?? (staged ? "HEAD" : null);
  return { diff: [...(from ? [from] : []), "--", ...paths], resetTo: null };
}

async function stash(r: Repo, args: string[], you: string | null): Promise<Body> {
  const clear = args[0] === "clear";
  const which = args.slice(1).find((a) => !a.startsWith("-")) ?? "stash@{0}";
  const exists = (await r.run(["rev-parse", "--verify", "-q", "refs/stash"])).code === 0;
  const lost = !exists ? { facts: [], total: 0 } : await commits(r, clear ? ["-g", "refs/stash"] : [which, "--no-walk"], "c", you);
  return {
    facts: lost.facts,
    sets: [{ id: "lost", unit: "changes", factIds: lost.facts.map((f) => f.id), total: lost.total }],
    target: "lost",
    decoys: [],
    notes: [],
    severity: "high",
    atRisk: lost.total,
  };
}

export async function gitReset(c: Command, cwd: string, signal: AbortSignal): Promise<Body> {
  const r = repo(cwd, signal);
  const args = subArgs(c);
  const you = await r.config("user.email");
  if (c.sub === "stash") return stash(r, args, you);

  const root = (await r.out(["rev-parse", "--show-toplevel"])).trim();
  const { diff, resetTo } = plan(c, args);
  const files = await fileFacts(root, cwd, await changed(r, diff), "modified", "f");

  let lostCommits = { facts: [] as CommitFact[], total: 0 };
  const notes: NoteCode[] = [];
  const to = resetTo ? await r.commit(resetTo) : null;
  if (resetTo && !to) throw new Error(`unknown revision ${resetTo}`);
  if (to) {
    const branch = (await r.run(["symbolic-ref", "--short", "-q", "HEAD"])).stdout.trim();
    const others = ["--not", ...(branch ? [`--exclude=${branch}`] : []), "--branches", "--remotes", "--tags"];
    lostCommits = await commits(r, ["HEAD", `^${to}`, ...others], "c", you);
    if (lostCommits.total > 0) notes.push("reflog-recoverable");
  }

  const status = await r.out(["status", "--porcelain=v2", "-z", "--untracked-files=all"]);
  const untracked = status.split("\0").filter((s) => s.startsWith("? ")).map((s) => s.slice(2));
  const kept = sample(await fileFacts(root, cwd, untracked, "untracked", "u"), "u", (f) => f.path);

  const lost = [...sample(files, "f", (f) => f.path), ...lostCommits.facts].slice(0, 9);
  const total = files.length + lostCommits.total;
  return {
    facts: [...lost, ...kept],
    sets: [
      { id: "lost", unit: "changes", factIds: lost.map((f) => f.id), total },
      ...(kept.length ? [{ id: "kept", unit: "files" as const, factIds: kept.map((f) => f.id), total: untracked.length }] : []),
    ],
    target: "lost",
    decoys: kept.length ? ["kept"] : [],
    notes,
    severity: "high",
    atRisk: total,
  };
}
