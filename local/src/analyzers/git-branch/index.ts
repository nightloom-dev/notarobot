// git branch -D / --delete --force (SPEC §5): the commits that only the deleted branch holds;
// commits other refs also hold are decoys.
import type { Command } from "../../../../packages/core/src/index.ts";
import { commitBody, commits, type Found, repo, shared, subArgs } from "../git.ts";
import type { Body } from "../index.ts";

export async function gitBranch(c: Command, cwd: string, signal: AbortSignal): Promise<Body> {
  const r = repo(cwd, signal);
  const args = subArgs(c);
  const remote = args.some((a) => a === "--remotes" || /^-[a-zA-Z]*r/.test(a));
  const names = args.filter((a) => !a.startsWith("-"));
  const you = await r.config("user.email");
  const found: Found = { lost: [], landing: [], staying: [] };
  let shown: string | undefined; // the first branch that loses something, for type-back
  for (const name of names) {
    const ref = `refs/${remote ? "remotes" : "heads"}/${name}`;
    if (!(await r.commit(ref))) continue; // git refuses: no such branch
    const range = [ref, "--not", `--exclude=${ref}`, "--all"];
    const lost = await commits(r, range, "c", you);
    if (lost.total > 0) shown ??= name;
    found.lost.push(lost);
    found.staying.push(await commits(r, await shared(r, range, null, lost.total), "k", you));
  }
  return commitBody(found, { id: "t1", kind: "text", label: "branch", value: shown ?? names[0] ?? "" }, []);
}
