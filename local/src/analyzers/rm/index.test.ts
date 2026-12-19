import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type FileFact, plan } from "../../../../packages/core/src/index.ts";
import { cmd, factsOf, run, setOf, sh, useDemo } from "../fixtures/kit.ts";
import { analyze } from "../index.ts";
import { operands } from "./index.ts";

const { shared, fresh } = useDemo();
const byPath = (facts: unknown[]) => Object.fromEntries((facts as FileFact[]).map((f) => [f.path, f.git]));

describe("rm (AC-11)", () => {
  it("rm -rf src/legacy: unrecoverable holds exactly the modified, untracked and ignored files", async () => {
    const before = sh(shared.shop, "status", "--porcelain", "--ignored");
    const f = await run("rm", "rm -rf src/legacy", shared.shop);
    expect(sh(shared.shop, "status", "--porcelain", "--ignored")).toBe(before);
    expect(f.analyzer).toBe("rm");
    expect(byPath(factsOf(f, "unrecoverable"))).toEqual({
      "src/legacy/old-checkout.js": "modified",
      "src/legacy/migration-notes.md": "untracked",
      "src/legacy/prices.cache": "ignored",
    });
    expect(byPath(factsOf(f, "recoverable"))).toEqual({ "src/legacy/old-cart.js": "clean" });
    expect(f.atRisk).toBe(3);
    expect(f.facts.find((x) => x.id === f.typeBack)).toMatchObject({ label: "path", value: "src/legacy" });
  });

  it("rm -rf dist (ignored build output) and node_modules are nothing at risk", async () => {
    for (const raw of ["rm -rf dist", "rm -r -f node_modules", "rm -rf missing"]) expect((await run("rm", raw, shared.shop)).atRisk).toBe(0);
    const f = await run("rm", "rm -rf dist", shared.shop);
    expect(factsOf(f, "recoverable")).toMatchObject([{ path: "dist", dir: true, git: "ignored", rebuildable: true }]);
  });

  it("globs, the secret badge and files outside any repo", async () => {
    const f = await run("rm", "rm -rf packages/*/.env", shared.shop);
    expect(factsOf(f, "unrecoverable")).toMatchObject([{ path: "packages/receipt-kit/.env", secret: true, git: "ignored" }]);
    const d = fresh();
    mkdirSync(join(d.root, "loose"));
    writeFileSync(join(d.root, "loose", "a.txt"), "a");
    const loose = await run("rm", "rm -rf loose", d.root);
    expect(factsOf(loose, "unrecoverable")).toMatchObject([{ path: "loose/a.txt", git: "none" }]);
  });

  it("outside any repo, a walk past 5,000 entries gives partial facts: lower-bound totals, no count to type", async () => {
    const d = fresh();
    const big = join(d.root, "big");
    mkdirSync(big);
    for (let i = 0; i < 5100; i++) writeFileSync(join(big, `f${i}.txt`), "x");
    const f = await run("rm", "rm -rf big", d.root);
    expect(f.notes).toEqual(["partial"]);
    expect(setOf(f, "unrecoverable")!.total).toBeGreaterThan(0); // the time budget can stop the walk before the entry cap on a busy machine
    expect(setOf(f, "unrecoverable")!.total).toBeLessThan(5100);
    expect(plan(f).kinds).not.toContain("type-number");
  });

  it("find … -delete lists what find matches", async () => {
    const f = await run("rm", ["find", "src", "-name", "*.cache", "-delete"], shared.shop);
    expect(byPath(factsOf(f, "unrecoverable"))).toEqual({ "src/legacy/prices.cache": "ignored" });
  });

  it("paths outside the project, ~ and / are a critical type-back of the path", async () => {
    for (const [raw, value] of [["rm -rf /", "/"], ["rm -rf ~", homedir()], ["rm -rf ../origin.git", join(shared.root, "origin.git")]] as const) {
      const f = await analyze({ kind: "check", analyzer: "rm", command: cmd(raw, shared.shop), also: [] }, {
        lookupPackages: async () => [],
        now: () => new Date(),
        signal: new AbortController().signal,
        sessionCwd: shared.shop,
      });
      expect(f).toMatchObject({ analyzer: "rm", severity: "critical", notes: ["outside-project"], atRisk: 1, typeBack: "t1" });
      expect(f.facts).toEqual([{ id: "t1", kind: "text", label: "path", value }]);
      expect(setOf(f, "unrecoverable")).toBeUndefined();
    }
  });

  it("operands skip flags and keep everything after --", () => {
    expect(operands(["rm", "-rf", "--", "-weird", "a"])).toEqual(["-weird", "a"]);
    expect(operands(["rm", "-r", "~/x"])).toEqual([join(homedir(), "x")]);
  });
});
