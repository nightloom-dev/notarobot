// Git helpers shared by the git analyzers: the words after the subcommand, a runner bound to one
// repo and signal, and commit samples with their real count.
import type { Command, CommitFact, NoteCode, TextFact } from "../../../packages/core/src/index.ts";
import { git } from "../exec/index.ts";
import { sample } from "./files.ts";
import type { Body } from "./index.ts";

/** The words after the git subcommand: `["-f", "origin", "main"]` for `git -C app push -f origin main`. */
export function subArgs(c: Command): string[] {
  const a = c.argv;
  let i = 1;
  while (i < a.length && a[i]!.startsWith("-")) i += a[i] === "-C" || a[i] === "-c" ? 2 : 1;
  return a.slice(i + 1);
}

export type Repo = ReturnType<typeof repo>;

/** A git runner for one directory; every call is read-only (exec checks) and aborts with `signal`. */
export function repo(cwd: string, signal: AbortSignal) {
  const run = (args: string[]) => git(cwd, args, { signal });
  /** stdout of a call that must succeed. */
  const out = async (args: string[]) => {
    const r = await run(args);
    if (r.code !== 0) throw new Error(`git ${args[0]} exited with ${r.code}`);
    return r.stdout;
  };
  /** The commit a rev names, or null. */
  const commit = async (rev: string) => {
    const r = await run(["rev-parse", "--verify", "-q", `${rev}^{commit}`]);
    return r.code === 0 ? r.stdout.trim() : null;
  };
  const config = async (key: string) => {
    const r = await run(["config", "--get", key]);
    return r.code === 0 ? r.stdout.trim() : null;
  };
  return { cwd, run, out, commit, config };
}

const FMT = "--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%s";

/**
 * Commits of a rev-list range (`[tip, "^base"]`, `[tip, "--not", "--all"]`…): newest first, at most
 * 9 as facts with ids `<prefix>1…`, and the real total. `you` is the repo's `user.email`.
 */
export async function commits(r: Repo, range: string[], prefix: string, you: string | null) {
  if (range.length === 0) return { facts: [] as CommitFact[], total: 0 };
  const [log, count] = await Promise.all([
    r.out(["log", "--no-show-signature", FMT, "--max-count=9", ...range, "--"]),
    r.out(["rev-list", "--count", ...range, "--"]),
  ]);
  const facts = log
    .split("\n")
    .filter(Boolean)
    .map((line, i): CommitFact => {
      const [sha = "", author = "", email = "", date = "", subject = ""] = line.split("\x1f");
      return { id: `${prefix}${i + 1}`, kind: "commit", sha, author, email, date, subject, you: !!you && email.toLowerCase() === you.toLowerCase() };
    });
  return { facts, total: Number(count.trim()) };
}

/** Above this many lost commits the shared-history decoys are skipped: finding them walks the whole range. */
const SHARED_CAP = 20_000;

/**
 * Where the shared history starts: the merge bases of two tips, else the boundary of `range` (its
 * first commits that other refs also hold). Empty past `SHARED_CAP` lost commits.
 */
export async function shared(r: Repo, range: string[], tips: [string, string] | null, lostTotal: number): Promise<string[]> {
  if (tips) {
    const res = await r.run(["merge-base", "--all", ...tips]);
    return res.code === 0 ? res.stdout.split("\n").filter(Boolean) : [];
  }
  if (lostTotal > SHARED_CAP) return [];
  const out = await r.out(["rev-list", "--boundary", ...range, "--"]);
  return out.split("\n").filter((l) => l.startsWith("-")).map((l) => l.slice(1));
}

type Commits = Awaited<ReturnType<typeof commits>>;
/** Commit samples per set, from one or more refs or refspecs. */
export type Found = { lost: Commits[]; landing: Commits[]; staying: Commits[] };

/**
 * The body of a commit analyzer: `lost` (target, always present), `landing` and `staying` (decoys,
 * when not empty), samples merged without repeats and renumbered, `t1` the type-back text fact.
 */
export function commitBody(found: Found, text: TextFact, notes: NoteCode[]): Body {
  const sets = (["lost", "landing", "staying"] as const).map((id) => {
    const facts = sample(found[id].flatMap((f) => f.facts), { lost: "c", landing: "l", staying: "k" }[id], (f) => f.sha);
    return { id, facts, total: found[id].reduce((n, f) => n + f.total, 0) };
  });
  const shown = sets.filter((s) => s.id === "lost" || s.facts.length > 0);
  return {
    facts: [...sets.flatMap((s) => s.facts), text],
    sets: shown.map((s) => ({ id: s.id, unit: "commits", factIds: s.facts.map((f) => f.id), total: s.total })),
    target: "lost",
    decoys: shown.filter((s) => s.id !== "lost").map((s) => s.id),
    typeBack: text.id,
    notes,
    severity: "high",
    atRisk: sets[0]!.total,
  };
}
