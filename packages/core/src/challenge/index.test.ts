import { describe, expect, it } from "vitest";
import type { AnswerKey } from "../challenge.ts";
import type { Facts } from "../facts.ts";
import { DEMO, deleteRows, fallback, forcePush, install, publish } from "../fixtures/index.ts";
import { answerKey, check, fill, plan } from "../index.ts";

const MIN = 1500;

describe("plan", () => {
  it("allows the analyzer's kinds with the tile mix of SPEC §7.2", () => {
    expect(plan(forcePush)).toEqual({
      kinds: ["select-all", "type-number"],
      target: "lost",
      decoys: ["landing", "staying"],
      minTarget: 3,
      minDecoys: 2,
    });
    expect(plan(deleteRows).kinds).toEqual(["type-number", "select-all", "type-back"]);
    expect(plan(deleteRows).typeBack).toBe("t1");
    expect(plan(install)).toMatchObject({ kinds: ["select-all"], minTarget: 1, minDecoys: 1 });
  });
  it("only type-back for fallback Facts, remote-moved, no-dry-run and critical", () => {
    const only = { kinds: ["type-back"], typeBack: "t1" };
    expect(plan(fallback)).toEqual({ ...only, target: "", decoys: [], minTarget: 0, minDecoys: 0 });
    expect(plan({ ...forcePush, notes: ["remote-moved"] })).toMatchObject(only);
    expect(plan({ ...deleteRows, notes: ["no-dry-run"] })).toMatchObject(only);
    expect(plan({ ...deleteRows, severity: "critical" })).toMatchObject(only);
  });
  it("types back a dropped table first and drops kinds the facts cannot carry", () => {
    const dropped: Facts = {
      ...deleteRows,
      facts: [{ id: "b1", kind: "table", name: "orders", rows: 3917 }, deleteRows.facts[3]!],
      sets: [{ id: "dropped", unit: "tables", factIds: ["b1"], total: 1 }],
      target: "dropped",
    };
    expect(plan(dropped).kinds).toEqual(["type-back", "type-number"]); // one tile is not a grid
    expect(plan({ ...publish, typeBack: undefined }).kinds).toEqual(["select-all"]);
  });
  it("never asks for a number when a cap made the totals lower bounds", () => {
    expect(plan(deleteRows).kinds).toContain("type-number");
    expect(plan({ ...deleteRows, notes: ["partial"] }).kinds).not.toContain("type-number");
  });
  it("gives every demo scenario at least one kind", () => {
    for (const f of Object.values(DEMO)) expect(plan(f).kinds.length).toBeGreaterThan(0);
  });
});

describe("answerKey", () => {
  const p = plan(forcePush);
  it("select-all: the target tiles the screen shows", () => {
    const tiles = ["c3", "l1", "c1", "k2", "c2", "l2"];
    expect(answerKey(forcePush, p, { kind: "select-all", tiles })).toEqual({ kind: "select-all", ids: ["c3", "c1", "c2"] });
  });
  it("type-number: the set total; type-back: the text value", () => {
    expect(answerKey(deleteRows, plan(deleteRows), { kind: "type-number", set: "affected" })).toEqual({
      kind: "type-number",
      value: 1284,
    });
    expect(answerKey(fallback, plan(fallback), { kind: "type-back", fact: "t1" })).toEqual({
      kind: "type-back",
      text: "terraform destroy",
    });
  });
  it("throws on a kind outside the plan or an unknown id", () => {
    expect(() => answerKey(forcePush, p, { kind: "type-back", fact: "t1" })).toThrow();
    expect(() => answerKey(forcePush, p, { kind: "type-number", set: "nope" })).toThrow();
  });
});

// AC-16 (the core half; strikes, Stop and expiry are counted by the challenge store, stream C).
describe("AC-16 check", () => {
  const tiles: AnswerKey = { kind: "select-all", ids: ["c1", "c2", "c3"] };
  const rows: AnswerKey = { kind: "type-number", value: 1284 };
  it("passes the exact tile set in any order", () => {
    expect(check(tiles, { picked: ["c3", "c1", "c2"] }, 4000, MIN)).toEqual({ ok: true });
  });
  it("names a missing target tile", () => {
    expect(check(tiles, { picked: ["c1", "c2"] }, 4000, MIN)).toEqual({ ok: false, why: "missed", missed: ["c3"], extra: [] });
  });
  it("names an extra tile", () => {
    expect(check(tiles, { picked: ["c1", "c2", "c3", "l1"] }, 4000, MIN)).toEqual({
      ok: false,
      why: "extra",
      missed: [],
      extra: ["l1"],
    });
  });
  it("reports missed before extra when both happen", () => {
    expect(check(tiles, { picked: ["c1", "l1"] }, 4000, MIN)).toMatchObject({ why: "missed", missed: ["c2", "c3"], extra: ["l1"] });
  });
  it("is too fast under the minimum time, even when right", () => {
    expect(check(tiles, { picked: ["c1", "c2", "c3"] }, 900, MIN)).toMatchObject({ ok: false, why: "too-fast" });
  });
  it("accepts 1,284 and 1284 and rejects a wrong number", () => {
    for (const typed of ["1284", "1,284", " 1 284 ", "1.284", "01284"]) expect(check(rows, { typed }, 4000, MIN)).toEqual({ ok: true });
    for (const typed of ["1285", "128", "", "1,284 rows", "-1284"]) expect(check(rows, { typed }, 4000, MIN)).toMatchObject({ why: "number" });
  });
  it("matches type-back after trimming only", () => {
    const key: AnswerKey = { kind: "type-back", text: "main" };
    expect(check(key, { typed: "  main\n" }, 4000, MIN)).toEqual({ ok: true });
    expect(check(key, { typed: "Main" }, 4000, MIN)).toMatchObject({ why: "text" });
  });
  it("treats an answer of the wrong shape, Stop included, as wrong", () => {
    expect(check(tiles, { stop: true }, 4000, MIN)).toMatchObject({ why: "missed" });
    expect(check(rows, { picked: ["c1"] }, 4000, MIN)).toMatchObject({ why: "number" });
  });
});

describe("AC-16 fill", () => {
  it("fills total, author and unit", () => {
    expect(fill("This would delete {who:lost}'s {n:lost} {what:lost}", forcePush)).toBe("This would delete Maria's 3 commits");
    expect(fill("This removes {n:affected} {what:affected}", deleteRows)).toBe("This removes 1,284 rows");
  });
  it("uses the singular for a total of 1", () => {
    expect(fill("{n:flagged} {what:flagged}", install)).toBe("1 package");
  });
  it("says N people from two authors on", () => {
    expect(fill("{who:staying}", forcePush)).toBe("2 people");
    expect(fill("{who:uploaded}", publish)).toBe("someone");
  });
  it("leaves an unknown set as written", () => {
    expect(fill("{n:nope} and {x:lost}", forcePush)).toBe("{n:nope} and {x:lost}");
  });
});
