import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FileFact } from "../../../../packages/core/src/index.ts";
import { factsOf, run, setOf, sh, useDemo } from "../fixtures/kit.ts";
import { dryRun } from "./index.ts";

const { shared } = useDemo();
const files = (facts: unknown[]) => facts as FileFact[];

describe("git clean (AC-09)", () => {
  it("clean -fdx lists the fake .env with the secret badge, first; rebuildable folders are marked and not at risk", async () => {
    const before = sh(shared.shop, "status", "--porcelain", "--ignored");
    const f = await run("git-clean", "git clean -fdx", shared.shop);
    expect(sh(shared.shop, "status", "--porcelain", "--ignored")).toBe(before);
    expect(f.analyzer).toBe("git-clean");
    const removed = files(factsOf(f, "removed"));
    expect(removed[0]).toMatchObject({ path: "packages/receipt-kit/.env", secret: true, git: "ignored", dir: false });
    expect(removed.map((x) => x.path).sort()).toEqual(
      ["data", "dist", "node_modules", "packages/receipt-kit/.env", "src/legacy/migration-notes.md", "src/legacy/prices.cache"].sort(),
    );
    expect(removed.find((x) => x.path === "node_modules")).toMatchObject({ dir: true, rebuildable: true, git: "ignored" });
    expect(removed.find((x) => x.path === "node_modules")!.bytes).toBeGreaterThan(0);
    expect(removed.find((x) => x.path === "src/legacy/migration-notes.md")?.git).toBe("untracked");
    expect(f.atRisk).toBe(4); // data, .env, migration notes, prices.cache; not dist or node_modules
    expect(f.decoys).toEqual(["kept"]);
    expect(files(factsOf(f, "kept")).every((x) => x.git === "clean")).toBe(true);
  });

  it("clean -f without -x keeps ignored files; paths are relative to the cwd", async () => {
    const f = await run("git-clean", "git clean -f", join(shared.shop, "src"));
    expect(files(factsOf(f, "removed")).map((x) => x.path)).toEqual(["legacy/migration-notes.md"]);
    expect(setOf(f, "removed")?.total).toBe(1);
  });

  it("dryRun never keeps -f", () => {
    expect(dryRun(["-fdx"])).toEqual(["clean", "-n", "-dx"]);
    expect(dryRun(["-f", "-e", "*.cache", "-d", "--", "src"])).toEqual(["clean", "-n", "--exclude=*.cache", "-d", "--", "src"]);
    expect(dryRun(["--force", "-ffx"])).toEqual(["clean", "-n", "-x"]);
  });
});
