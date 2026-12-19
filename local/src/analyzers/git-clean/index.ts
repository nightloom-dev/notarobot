// git clean -f [-d] [-x|-X] [-e <pattern>] [<paths>] (SPEC §5): the same command with -n instead
// of -f lists what goes; tracked files in the same folders are decoys.
import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Command, FileFact } from "../../../../packages/core/src/index.ts";
import { byRisk, du, rebuildName, sample, secret } from "../files.ts";
import { type Repo, repo, subArgs } from "../git.ts";
import type { Body } from "../index.ts";

const DROP = new Set(["-f", "--force", "-i", "--interactive", "-q", "--quiet", "-n", "--dry-run"]);

/** The dry-run form of a `git clean` argument list: never -f, always -n. */
export function dryRun(args: string[]): string[] {
  const out = ["clean", "-n"];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") {
      out.push(...args.slice(i));
      break;
    }
    if (DROP.has(a)) continue;
    if (a === "-e") out.push(`--exclude=${args[++i] ?? ""}`);
    else if (/^-[a-zA-Z]+$/.test(a)) {
      if (a.includes("e")) throw new Error("git clean: -e inside a flag group");
      const rest = a.slice(1).replace(/[fiqn]/g, "");
      if (rest) out.push(`-${rest}`);
    } else out.push(a);
  }
  return out;
}

async function fileFact(r: Repo, rel: string, ignored: boolean, id: string): Promise<FileFact> {
  const dir = rel.endsWith("/");
  const path = rel.replace(/\/$/, "");
  const abs = join(r.cwd, path);
  const bytes = dir ? await du(abs) : ((await lstat(abs).catch(() => null))?.size ?? 0);
  const git = ignored ? "ignored" : "untracked";
  return { id, kind: "file", path, bytes, git, secret: secret(path), dir, rebuildable: ignored && rebuildName(path) };
}

const lines = (out: string, sep = "\n") => out.split(sep).filter(Boolean);

export async function gitClean(c: Command, cwd: string, signal: AbortSignal): Promise<Body> {
  const r = repo(cwd, signal);
  const listed = lines(await r.out(dryRun(subArgs(c))))
    .filter((l) => l.startsWith("Would remove "))
    .map((l) => l.slice(13).replace(/^"(.*)"$/, "$1"));
  const ignoredOut = listed.length ? await r.run(["check-ignore", "--", ...listed]) : { stdout: "" };
  const ignored = new Set(lines(ignoredOut.stdout));
  const removed = (await Promise.all(listed.map((p, i) => fileFact(r, p, ignored.has(p), `f${i + 1}`)))).sort(byRisk);

  const near = [...new Set(removed.map((f) => dirname(f.path)))].slice(0, 20);
  const tracked = near.length ? lines(await r.out(["ls-files", "-z", "--", ...near]), "\0").slice(0, 9) : [];
  const kept = await Promise.all(
    tracked.map(async (p, i): Promise<FileFact> => {
      const bytes = (await lstat(join(cwd, p)).catch(() => null))?.size ?? 0;
      return { id: `k${i + 1}`, kind: "file", path: p, bytes, git: "clean", secret: secret(p), dir: false, rebuildable: false };
    }),
  );

  const shown = sample(removed, "f", (f) => f.path);
  return {
    facts: [...shown, ...kept],
    sets: [
      { id: "removed", unit: "files", factIds: shown.map((f) => f.id), total: removed.length },
      ...(kept.length ? [{ id: "kept", unit: "files" as const, factIds: kept.map((f) => f.id), total: kept.length }] : []),
    ],
    target: "removed",
    decoys: kept.length ? ["kept"] : [],
    notes: [],
    severity: "high",
    atRisk: removed.filter((f) => !f.rebuildable).length,
  };
}
