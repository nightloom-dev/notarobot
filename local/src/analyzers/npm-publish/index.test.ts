import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FileFact } from "../../../../packages/core/src/index.ts";
import { factsOf, run, setOf, useDemo } from "../fixtures/kit.ts";
import packed from "./fixtures/pack-receipt-kit.json" with { type: "json" };
import { publishArgs } from "./index.ts";

const { shared, fresh } = useDemo();
const paths = (facts: unknown[]) => (facts as FileFact[]).map((f) => f.path);

describe("npm publish (AC-12)", () => {
  it("the demo package uploads .env with the secret badge; test/ and notes.md stay", async () => {
    const f = await run("npm-publish", "npm publish", shared.pkg);
    expect(f.analyzer).toBe("npm-publish");
    const up = factsOf(f, "uploaded") as FileFact[];
    expect(up[0]).toMatchObject({ path: ".env", secret: true, git: "ignored", bytes: 41 });
    expect(paths(up).sort()).toEqual(packed[0]!.files.map((x) => x.path).sort()); // same list as the U3 fixture
    expect(paths(factsOf(f, "left-out")).sort()).toEqual([".npmignore", "notes.md", "test"]);
    expect(f.notes).toEqual(["scripts-not-run"]);
    expect(f.severity).toBe("critical");
    expect(f.atRisk).toBe(4);
    expect(setOf(f, "uploaded")?.total).toBe(4);
  });

  it("paths are relative to the cwd when the folder is given", async () => {
    const f = await run("npm-publish", "npm publish packages/receipt-kit --access public", shared.shop);
    expect(paths(factsOf(f, "uploaded"))[0]).toBe("packages/receipt-kit/.env");
  });

  it("runs no lifecycle script: a prepack that writes a marker leaves none", async () => {
    const d = fresh();
    const manifest = JSON.parse(readFileSync(join(d.pkg, "package.json"), "utf8"));
    manifest.scripts = { prepack: "node -e \"require('fs').writeFileSync('PREPACK_RAN', '')\"", prepare: "node -e \"require('fs').writeFileSync('PREPARE_RAN', '')\"" };
    writeFileSync(join(d.pkg, "package.json"), JSON.stringify(manifest));
    const f = await run("npm-publish", "npm publish", d.pkg);
    expect(f.atRisk).toBe(4);
    expect(existsSync(join(d.pkg, "PREPACK_RAN"))).toBe(false);
    expect(existsSync(join(d.pkg, "PREPARE_RAN"))).toBe(false);
  });

  it("--dry-run is nothing at risk; a tarball falls back", async () => {
    expect((await run("npm-publish", "npm publish --dry-run", shared.pkg)).atRisk).toBe(0);
    expect((await run("npm-publish", "npm publish ./receipt-kit-1.4.0.tgz", shared.pkg)).analyzer).toBe("fallback");
    expect(publishArgs(["npm", "publish", "--tag", "next", "pkg"])).toEqual({ folder: "pkg", dryRun: false });
  });
});
