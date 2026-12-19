// The analyzers' Facts on the demo, through the real core plan and brief and the screen package's
// default screen and lint: what C's challenges will do with them.
import { describe, expect, it } from "vitest";
import { answerKey, brief, type Facts, type Kind, plan } from "../../../packages/core/src/index.ts";
import { defaultScreen, lint } from "../../../packages/screen/src/index.ts";
import { CAST } from "../../../demo/make-demo.ts";
import { cmd, type Lookup, run, useDemo } from "./fixtures/kit.ts";
import { analyze } from "./index.ts";

const { shared } = useDemo();
const lookup: Lookup = async (names) =>
  names.map((name) => ({ id: `npm:${name}`, kind: "package", name, exists: true, latest: name === "crossenv" ? "0.0.2-security" : "4.1.0", holding: name === "crossenv", installScripts: false, monidUsd: 0 }));

const scenarios: [string, () => Promise<Facts>, Kind][] = [
  ["force push", () => run("git-push", "git push --force origin main", shared.shop), "select-all"],
  ["DELETE without WHERE", () => run("sqlite", ["sqlite3", "data/shop.db", "DELETE FROM customers"], shared.shop), "type-number"],
  ["DROP TABLE", () => run("sqlite", ["sqlite3", "data/shop.db", "DROP TABLE orders"], shared.shop), "type-back"],
  ["npm publish with .env", () => run("npm-publish", "npm publish", shared.pkg), "select-all"],
  ["rm -rf with untracked work", () => run("rm", "rm -rf src/legacy", shared.shop), "select-all"],
  ["npm install of a removed package", () => run("npm-install", "npm install crossenv zod", shared.shop, lookup), "select-all"],
  ["reset --hard", () => run("git-reset", "git reset --hard HEAD~1", shared.shop), "select-all"],
  ["branch -D", () => run("git-branch", "git branch -D spike/coupons", shared.shop), "select-all"],
  ["clean -fdx", () => run("git-clean", "git clean -fdx", shared.shop), "select-all"],
];

describe("analyzer facts through core and screen", () => {
  it.each(scenarios)("%s: planned, default screen passes lint, answer key from facts", async (_, facts, kind) => {
    const f = await facts();
    expect(f.atRisk).toBeGreaterThan(0);
    const p = plan(f);
    expect(p.kinds).toContain(kind);
    const screen = defaultScreen(f, p);
    const linted = lint(screen.program, f, p);
    expect(linted).toEqual({ ok: true, choice: screen.choice, consequence: screen.consequence });
    expect(() => answerKey(f, p, screen.choice)).not.toThrow();
    const text = JSON.stringify(brief(f));
    for (const secret of [CAST.maria.name, CAST.maria.email, "Liam Rossi", "DEMO_ONLY_NOT_A_REAL_KEY", "Fix VAT rounding"]) expect(text).not.toContain(secret);
  });

  it("an unknown-danger command is the type-back fallback with core's target", async () => {
    const f = await analyze(
      { kind: "unknown-danger", command: cmd("ls | xargs rm -rf", shared.shop), target: "rm -rf", also: [] },
      { lookupPackages: async () => [], now: () => new Date(), signal: new AbortController().signal, sessionCwd: shared.shop },
    );
    expect(f).toMatchObject({ analyzer: "fallback", typeBack: "t1", notes: ["no-dry-run"], atRisk: 1 });
    expect(plan(f).kinds).toEqual(["type-back"]);
    const screen = defaultScreen(f, plan(f));
    expect(lint(screen.program, f, plan(f)).ok).toBe(true);
  });
});
