// git push --force / +refspec / --delete / lease (SPEC §5): which commits the remote branch loses,
// which land and which stay. The remote is read with `ls-remote` (no fetch: a fetch writes refs).
import type { Command, CommitFact, Fact, NoteCode } from "../../../../packages/core/src/index.ts";
import type { Body } from "../index.ts";
import { boundary, commits, type Repo, repo, subArgs } from "../git.ts";

/** Options whose value is the next word. */
const VALUE = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);

export type PushArgs = {
  remote: string | null;
  specs: string[];
  force: boolean;
  del: boolean;
  dryRun: boolean;
  all: boolean;
  /** `--force-with-lease` alone: every pushed ref is leased against its tracking ref. */
  leaseAll: boolean;
  /** `--force-with-lease=<ref>[:<expect>]` values. */
  leases: string[];
};

export function parsePush(args: string[]): PushArgs {
  const p: PushArgs = { remote: null, specs: [], force: false, del: false, dryRun: false, all: false, leaseAll: false, leases: [] };
  const pos: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") {
      pos.push(...args.slice(i + 1));
      break;
    }
    if (VALUE.has(a)) {
      if (a === "--repo") p.remote = args[i + 1] ?? null;
      i++;
    } else if (a.startsWith("--repo=")) p.remote = a.slice(7);
    else if (a === "--force") p.force = true;
    else if (a === "--delete") p.del = true;
    else if (a === "--dry-run") p.dryRun = true;
    else if (a === "--all" || a === "--branches") p.all = true;
    else if (a === "--mirror" || a === "--prune") throw new Error(`git push ${a} has no dry run`);
    else if (a === "--force-with-lease") p.leaseAll = true;
    else if (a.startsWith("--force-with-lease=")) p.leases.push(a.slice(19));
    else if (/^-[a-zA-Z]+$/.test(a)) {
      p.force ||= a.includes("f");
      p.del ||= a.includes("d");
      p.dryRun ||= a.includes("n");
    } else if (!a.startsWith("-")) pos.push(a);
  }
  if (pos.length > 0) p.remote = pos[0]!;
  p.specs = pos.slice(1);
  return p;
}

const full = (name: string) => (name.startsWith("refs/") ? name : `refs/heads/${name}`);
const short = (ref: string) => ref.replace(/^refs\/(heads|tags)\//, "");

type Spec = { src: string | null; dst: string; plus: boolean };

async function specsOf(r: Repo, p: PushArgs, remote: string): Promise<Spec[]> {
  let cur: string | null | undefined;
  const current = async () => {
    if (cur === undefined) {
      const h = await r.run(["symbolic-ref", "--short", "-q", "HEAD"]);
      cur = h.code === 0 ? h.stdout.trim() : null;
    }
    if (!cur) throw new Error("detached HEAD: no branch to push");
    return cur;
  };
  if (p.all) {
    const heads = (await r.out(["for-each-ref", "--format=%(refname)", "refs/heads"])).split("\n").filter(Boolean);
    return heads.map((h) => ({ src: h, dst: h, plus: false }));
  }
  if (p.specs.length === 0) {
    const b = await current();
    const up = await r.run(["rev-parse", "--symbolic-full-name", "@{push}"]);
    const prefix = `refs/remotes/${remote}/`;
    const dst = up.code === 0 && up.stdout.startsWith(prefix) ? up.stdout.trim().slice(prefix.length) : b;
    return [{ src: `refs/heads/${b}`, dst: full(dst), plus: false }];
  }
  const out: Spec[] = [];
  for (const raw of p.specs) {
    const plus = raw.startsWith("+");
    const s = plus ? raw.slice(1) : raw;
    if (p.del) out.push({ src: null, dst: full(s), plus });
    else if (s.includes(":")) {
      const [src, dst] = [s.slice(0, s.indexOf(":")), s.slice(s.indexOf(":") + 1)];
      out.push({ src: src || null, dst: full(dst || src), plus });
    } else out.push({ src: s, dst: full(s === "HEAD" ? await current() : s), plus });
  }
  return out;
}

/** Remote tips by full ref name, or null when `ls-remote` failed or timed out. */
async function lsRemote(r: Repo, remote: string, refs: string[]): Promise<Map<string, string> | null> {
  try {
    const res = await r.run(["ls-remote", "--", remote, ...refs]);
    if (res.code !== 0) return null;
    const tips = new Map<string, string>();
    for (const line of res.stdout.split("\n")) {
      const [sha, ref] = line.split("\t");
      if (sha && ref) tips.set(ref, sha);
    }
    return tips;
  } catch {
    return null;
  }
}

export async function gitPush(c: Command, cwd: string, signal: AbortSignal): Promise<Body> {
  const r = repo(cwd, signal);
  const p = parsePush(subArgs(c));
  const notes = new Set<NoteCode>();
  const empty: Body = { facts: [], sets: [{ id: "lost", unit: "commits", factIds: [], total: 0 }], target: "lost", decoys: [], notes: [], severity: "high", atRisk: 0 };
  if (p.dryRun) return empty;

  const branch = (await r.run(["symbolic-ref", "--short", "-q", "HEAD"])).stdout.trim();
  const remote =
    p.remote ??
    (await r.config(`branch.${branch}.pushRemote`)) ??
    (await r.config("remote.pushDefault")) ??
    (await r.config(`branch.${branch}.remote`)) ??
    "origin";
  const named = (await r.config(`remote.${remote}.url`)) !== null || (await r.config(`remote.${remote}.pushurl`)) !== null;
  if (!named && !/[/:]|^\.$/.test(remote)) throw new Error(`unknown remote ${remote}`);
  const tracking = (dst: string) => (named && dst.startsWith("refs/heads/") ? `refs/remotes/${remote}/${dst.slice(11)}` : null);

  const leaseOf = (dst: string): { expect: string | null } | null => {
    for (const l of p.leases) {
      const [ref = "", expect] = l.split(":");
      if (full(ref) === dst) return { expect: expect ?? null };
    }
    return p.leaseAll ? { expect: null } : null;
  };

  const specs = (await specsOf(r, p, remote)).filter((s) => !s.dst.startsWith("refs/tags/"));
  const forced = specs.filter((s) => p.force || s.plus || s.src === null || leaseOf(s.dst));
  const needLs = forced.some((s) => !leaseOf(s.dst));
  const tips = needLs ? await lsRemote(r, remote, forced.map((s) => s.dst)) : new Map<string, string>();
  const you = await r.config("user.email");

  const lost: CommitFact[] = [];
  const landing: CommitFact[] = [];
  const staying: CommitFact[] = [];
  const totals = { lost: 0, landing: 0, staying: 0 };
  let unknown = false;
  let shown: string | null = null;

  for (const s of forced) {
    const newTip = s.src ? await r.commit(s.src) : null;
    if (s.src && !newTip) continue; // git refuses: the source matches nothing
    const track = tracking(s.dst);
    const trackTip = track ? await r.commit(track) : null;
    const lease = leaseOf(s.dst);
    let base: string | null;
    if (lease) {
      // Git refuses when the remote moved past the expected value, so these facts are exact.
      base = lease.expect ? await r.commit(lease.expect) : trackTip;
    } else if (tips === null) {
      if (!trackTip) throw new Error(`cannot read ${remote} and there is no ${track ?? "tracking ref"}`);
      notes.add("as-of-last-fetch");
      base = trackTip;
    } else {
      const remoteTip = tips.get(s.dst);
      if (!remoteTip) continue; // a new branch, or nothing to delete
      base = await r.commit(remoteTip);
      if (!base) {
        // The remote has commits this clone never fetched: what is lost is not knowable here.
        notes.add("remote-moved");
        unknown = true;
        base = trackTip;
      }
    }
    shown ??= short(s.dst);
    if (!base) continue;
    const range = newTip
      ? [base, `^${newTip}`]
      : [base, "--not", ...(track ? [`--exclude=${track}`] : []), `--exclude=refs/remotes/${remote}/HEAD`, "--all"];
    const l = await commits(r, range, "c", you);
    const shared = await boundary(r, range);
    const k = await commits(r, shared, "k", you);
    const n = newTip ? await commits(r, [newTip, `^${base}`], "l", you) : { facts: [], total: 0 };
    lost.push(...l.facts);
    staying.push(...k.facts);
    landing.push(...n.facts);
    totals.lost += l.total;
    totals.staying += k.total;
    totals.landing += n.total;
  }

  if (shown === null) return empty;
  const sets = [
    { id: "lost", list: lost, total: totals.lost, prefix: "c" },
    { id: "landing", list: landing, total: totals.landing, prefix: "l" },
    { id: "staying", list: staying, total: totals.staying, prefix: "k" },
  ].map((s) => {
    const seen = new Set<string>();
    const list = s.list.filter((f) => !seen.has(f.sha) && seen.add(f.sha)).slice(0, 9);
    return { ...s, list: list.map((f, i) => ({ ...f, id: `${s.prefix}${i + 1}` })) };
  });
  const text: Fact = { id: "t1", kind: "text", label: "branch", value: shown };
  return {
    facts: [...sets.flatMap((s) => s.list), text],
    sets: sets.filter((s) => s.id === "lost" || s.list.length > 0).map((s) => ({ id: s.id, unit: "commits" as const, factIds: s.list.map((f) => f.id), total: s.total })),
    target: "lost",
    decoys: sets.filter((s) => s.id !== "lost" && s.list.length > 0).map((s) => s.id),
    typeBack: "t1",
    notes: [...notes],
    severity: "high",
    atRisk: unknown ? Math.max(1, totals.lost) : totals.lost,
  };
}
