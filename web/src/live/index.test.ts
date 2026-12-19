import type { ChallengeView } from "@notarobot/api";
import { describe, expect, it } from "vitest";
import { playground } from "./index.ts";
import { afterAnswer, apply, current, initialState, parseEvent } from "./state.ts";

const view = (id: string, over: Partial<ChallengeView> = {}): ChallengeView => ({
  id,
  command: "git push --force origin main",
  cwd: "/tmp/shop",
  analyzer: "git-push",
  createdAt: "2026-12-19T15:00:00.000Z",
  expiresAt: "2026-12-19T15:05:00.000Z",
  attemptsLeft: 3,
  facts: {
    analyzer: "git-push",
    command: { raw: "git push --force origin main", argv: [], verb: "git", sub: "push", cwd: null, opaque: false },
    cwd: "/tmp/shop",
    facts: [],
    sets: [],
    target: "lost",
    decoys: [],
    notes: [],
    severity: "high",
    atRisk: 3,
    ms: 12,
  },
  screen: { text: "", done: false, source: "model" },
  status: "open",
  ...over,
});

describe("live state from daemon events", () => {
  it("streams the screen text, replaces a replayed challenge and tracks the queue", () => {
    let s = apply(initialState, { event: "challenge", data: view("a") });
    s = apply(s, { event: "screen-delta", data: { id: "a", text: "$picked = []\n" } });
    s = apply(s, { event: "screen-delta", data: { id: "a", text: "root = " } });
    expect(current(s)?.screen.text).toBe("$picked = []\nroot = ");
    s = apply(s, { event: "screen-done", data: { id: "a", source: "default" } });
    expect(current(s)?.screen).toEqual({ text: "$picked = []\nroot = ", done: true, source: "default" });
    // A reconnect replays the challenge as the daemon has it now: replaced, not duplicated.
    s = apply(s, { event: "challenge", data: view("a", { screen: { text: "x", done: true, source: "model" } }) });
    expect(s.challenges).toHaveLength(1);
    s = apply(s, { event: "challenge", data: view("b") });
    s = apply(s, { event: "queue", data: { waiting: 1 } });
    expect([current(s)?.id, s.waiting]).toEqual(["a", 1]);
    s = apply(s, { event: "resolved", data: { id: "a", status: "cancelled" } });
    expect(current(s)?.id).toBe("b");
  });

  it("applies answer results and never reopens a resolved challenge", () => {
    let s = apply(initialState, { event: "challenge", data: view("a") });
    s = afterAnswer(s, "a", { result: "retry", attemptsLeft: 2 });
    expect([current(s)?.status, current(s)?.attemptsLeft]).toEqual(["open", 2]);
    s = afterAnswer(s, "a", { result: "denied", attemptsLeft: 0 });
    expect(s.challenges[0]?.status).toBe("denied");
    s = apply(s, { event: "resolved", data: { id: "a", status: "expired" } });
    expect(s.challenges[0]?.status).toBe("denied");
    expect(apply(s, { event: "screen-delta", data: { id: "zz", text: "x" } })).toBe(s);
  });

  it("drops unknown or malformed events", () => {
    expect(parseEvent("queue", '{"waiting":2}')).toEqual({ event: "queue", data: { waiting: 2 } });
    expect(parseEvent("queue", '{"waiting":-1}')).toBeNull();
    expect(parseEvent("queue", "not json")).toBeNull();
    expect(parseEvent("toString", "{}")).toBeNull();
  });

  it("keeps the playground stub until M2", () => {
    expect(() => playground()).toThrow("not implemented: E");
  });
});
