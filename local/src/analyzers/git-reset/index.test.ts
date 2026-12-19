import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { CommitFact, FileFact } from "../../../../packages/core/src/index.ts";
import { CAST } from "../../../../demo/make-demo.ts";
import { factsOf, run, setOf, sh, useDemo } from "../fixtures/kit.ts";

const { shared, fresh } = useDemo();
const paths = (facts: unknown[]) => (facts as FileFact[]).map((f) => f.path).sort();

describe("git reset --hard (AC-09)", () => {
  it("targets the 2 edited tracked files; the untracked file is a decoy", async () => {
    const d = fresh();
    appendFileSync(join(d.shop, "README.md"), "\nLocal note.\n"); // the demo already has old-checkout.js edited
    const before = sh(d.shop, "status", "--porcelain");
    const f = await run("git-reset", "git reset --hard", d.shop);
    expect(sh(d.shop, "status", "--porcelain")).toBe(before);
    expect(f.analyzer).toBe("git-reset");
    expect(f.atRisk).toBe(2);
    expect(paths(factsOf(f, "lost"))).toEqual(["README.md", "src/legacy/old-checkout.js"]);
    expect((factsOf(f, "lost") as FileFact[]).every((x) => x.git === "modified")).toBe(true);
    expect(f.decoys).toEqual(["kept"]);
    expect(paths(factsOf(f, "kept"))).toEqual(["src/legacy/migration-notes.md"]);
  });

  it("to an older rev also loses the commits no other ref holds, with the reflog note", async () => {
    const f = await run("git-reset", "git reset --hard HEAD~2", shared.shop);
    const lost = factsOf(f, "lost");
    expect(lost.filter((x) => x.kind === "commit").map((c) => (c as CommitFact).subject)).toEqual(["Add dark mode to receipts", "Rename cart helpers"]);
    expect(f.atRisk).toBe(3);
    expect(f.notes).toEqual(["reflog-recoverable"]);
  });

  it("paths are relative to the effective cwd", async () => {
    const f = await run("git-reset", "git checkout -- .", join(shared.shop, "src"));
    expect(paths(factsOf(f, "lost"))).toEqual(["legacy/old-checkout.js"]);
  });
});

describe("checkout, restore, stash", () => {
  it("checkout -- <path> and restore <path> lose the unstaged edit", async () => {
    for (const raw of ["git checkout -- src/legacy/old-checkout.js", "git restore src/legacy", "git restore --staged --worktree ."]) {
      const f = await run("git-reset", raw, shared.shop);
      expect(f.atRisk).toBe(1);
      expect(paths(factsOf(f, "lost"))).toEqual(["src/legacy/old-checkout.js"]);
    }
    expect((await run("git-reset", "git checkout -- README.md", shared.shop)).atRisk).toBe(0);
  });

  it("stash drop loses one entry, stash clear all; no stash is nothing at risk", async () => {
    const d = fresh();
    expect((await run("git-reset", "git stash clear", d.shop)).atRisk).toBe(0);
    const as = ["-c", `user.name=${CAST.you.name}`, "-c", `user.email=${CAST.you.email}`];
    sh(d.shop, ...as, "stash", "-q");
    appendFileSync(join(d.shop, "README.md"), "\nAgain.\n");
    sh(d.shop, ...as, "stash", "-q");
    const drop = await run("git-reset", "git stash drop", d.shop);
    expect(drop.atRisk).toBe(1);
    expect((factsOf(drop, "lost")[0] as CommitFact).you).toBe(true);
    expect((await run("git-reset", "git stash clear", d.shop)).atRisk).toBe(2);
    expect(setOf(drop, "lost")?.unit).toBe("changes");
  });
});
