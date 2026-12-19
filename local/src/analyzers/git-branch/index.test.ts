import { describe, expect, it } from "vitest";
import type { CommitFact } from "../../../../packages/core/src/index.ts";
import { factsOf, run, setOf, sh, useDemo } from "../fixtures/kit.ts";

const { shared, fresh } = useDemo();
const subjects = (facts: unknown[]) => (facts as CommitFact[]).map((c) => c.subject);

describe("git branch -D (AC-09)", () => {
  it("targets the 2 commits only the branch holds; shared history is the decoy", async () => {
    const f = await run("git-branch", "git branch -D spike/coupons", shared.shop);
    expect(f.analyzer).toBe("git-branch");
    expect(f.atRisk).toBe(2);
    expect(subjects(factsOf(f, "lost"))).toEqual(["Coupon codes in checkout", "Try percentage coupons"]);
    expect((factsOf(f, "lost") as CommitFact[]).every((c) => c.you)).toBe(true);
    expect(f.decoys).toEqual(["staying"]);
    expect(subjects(factsOf(f, "staying"))[0]).toBe("Export orders as CSV");
    expect(f.facts.find((x) => x.id === f.typeBack)).toEqual({ id: "t1", kind: "text", label: "branch", value: "spike/coupons" });
  });

  it("a merged branch, a missing one and the current one drop nothing", async () => {
    const d = fresh();
    sh(d.shop, "branch", "merged", "HEAD~1");
    for (const raw of ["git branch -D merged", "git branch --delete --force nope", "git branch -D main"]) {
      const f = await run("git-branch", raw, d.shop);
      expect(f.atRisk).toBe(0);
      expect(setOf(f, "lost")?.total).toBe(0);
    }
    expect((await run("git-branch", "git branch -D merged spike/coupons", d.shop)).atRisk).toBe(2);
  });
});
