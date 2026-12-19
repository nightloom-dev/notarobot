import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO, NOW, forcePush, publish } from "../fixtures/index.ts";
import { brief } from "../index.ts";

beforeEach(() => vi.useFakeTimers({ now: new Date(NOW) }));
afterEach(() => vi.useRealTimers());

// AC-17: no commit subject, row value, author name, email or file path reaches the model.
describe("AC-17 brief", () => {
  it.each(Object.entries(DEMO))("%s carries no private text", (_, facts) => {
    const text = JSON.stringify(brief(facts));
    const secrets = facts.facts.flatMap((f) => {
      if (f.kind === "commit") return [f.subject, f.author, ...f.author.split(" "), f.email, f.sha];
      if (f.kind === "row") return Object.values(f.cells).filter((v) => v.length > 2);
      if (f.kind === "file") return f.path.includes("/") ? [f.path] : [];
      return [];
    });
    for (const s of secrets) expect(text).not.toContain(s);
  });

  it("keeps ids, sets and structure", () => {
    const b = brief(forcePush);
    expect(b).toMatchObject({ analyzer: "git-push", verb: "git", sub: "push", target: "lost", decoys: ["landing", "staying"] });
    expect(b.sets).toEqual(forcePush.sets);
    expect(b.facts.slice(0, 4)).toEqual([
      { id: "c1", kind: "commit", author: "A1", you: false, age: "hours" },
      { id: "c2", kind: "commit", author: "A1", you: false, age: "hours" },
      { id: "c3", kind: "commit", author: "A1", you: false, age: "hours" },
      { id: "l1", kind: "commit", author: "A2", you: true, age: "hours" },
    ]);
    expect(b.facts.find((f) => f.id === "k2")).toMatchObject({ author: "A1", age: "weeks" });
    expect(b.facts.at(-1)).toEqual({ id: "t1", kind: "text", label: "branch" });
  });

  it("turns files into basename, extension and buckets; rows into column names", () => {
    expect(brief(publish).facts.find((f) => f.id === "f4")).toEqual({
      id: "f4", kind: "file", name: ".env", ext: "", git: "ignored", secret: true, dir: false, rebuildable: false, size: "small",
    });
    expect(brief(DEMO.rmLegacy).facts[0]).toMatchObject({ name: "old-checkout.js", ext: "js", size: "small" });
    expect(brief(DEMO.deleteRows).facts[0]).toEqual({ id: "r1", kind: "row", table: "customers", columns: ["id", "name", "email", "city"] });
    expect(brief(DEMO.install).facts[0]).toMatchObject({ name: "crossenv", holding: true, young: false, flagged: true });
  });
});
