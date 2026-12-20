import type { Facts, Scenario } from "@notarobot/api";
import { plan } from "@notarobot/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gitPush from "../../../e2e/ui/fixtures/git-push.json" with { type: "json" };
import { explain, hookLine, localLog, localTools } from "./playground.ts";

const facts = gitPush.facts as Facts;
const tiles = ["c3", "k1", "c1", "l2", "c2", "k2", "c4", "l1", "l3"];
const scenario: Scenario = {
  slug: "force-push",
  title: "Force push over Maria's work",
  command: facts.command.raw,
  facts,
  plan: plan(facts),
  screen: { program: gitPush.program, choice: { kind: "select-all", tiles }, consequence: "This would delete {who:lost}'s {n:lost} commits" },
  recordedAt: "2026-12-19T15:00:00Z",
  model: "claude-sonnet-5-5",
};

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  vi.useFakeTimers({ now: Date.parse("2026-12-19T16:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("playground answers, checked in the browser", () => {
  it("too fast, then a miss that names what is lost, then the third strike denies and is logged", async () => {
    const tools = localTools(scenario);
    expect(await tools.answer!({ picked: ["c1", "c2", "c3"] })).toEqual({
      result: "retry",
      message: "Too fast. Nobody reads 9 commits in a second.",
      attemptsLeft: 2,
    });
    vi.advanceTimersByTime(4000);
    const miss = (await tools.answer!({ picked: ["c1", "c2"] })) as { result: string; message: string };
    expect(miss.result).toBe("retry");
    expect(miss.message).toMatch(/^Try again\. This would delete Maria's 3 commits\.$/);
    expect(await tools.answer!({ typed: "3" })).toMatchObject({ result: "denied", attemptsLeft: 0 });
    // A finished challenge keeps its verdict.
    expect(await tools.answer!({ picked: ["c1", "c2", "c3"] })).toMatchObject({ result: "denied" });
    expect(localLog()).toMatchObject({
      entries: [{ verdict: "denied", firstTry: false, saved: { unit: "commits", total: 3 }, kind: "select-all" }],
      totals: { challenges: 1, caught: 1, saved: { commits: 3 } },
    });
  });

  it("the right tiles pass; Stop denies", async () => {
    const tools = localTools(scenario);
    vi.advanceTimersByTime(3000);
    expect(await tools.answer!({ picked: ["c3", "c1", "c2"] })).toMatchObject({ result: "pass", attemptsLeft: 3 });
    expect(await localTools(scenario).answer!({ stop: true })).toMatchObject({ result: "denied" });
    expect(localLog().entries.map((e) => [e.verdict, e.firstTry])).toEqual([
      ["denied", true],
      ["allowed", true],
    ]);
    expect(localLog().totals.caught).toBe(0);
  });
});

describe("what the page around a screen shows", () => {
  it("fills the consequence, marks what is at stake, and computes the answer key", () => {
    expect(explain(scenario)).toMatchObject({
      consequence: "This would delete Maria's 3 commits.",
      parts: ["This would delete Maria's ", "3", " commits."],
      placeholders: [
        { p: "{who:lost}", value: "Maria" },
        { p: "{n:lost}", value: "3" },
      ],
      key: expect.stringMatching(/^c\d, c\d, c\d$/),
    });
    const withUnit = { ...scenario, screen: { ...scenario.screen, consequence: "This installs {n:lost} flagged {what:lost}" } };
    expect(explain(withUnit).parts).toEqual(["This installs ", "3 flagged commits", "."]);
  });

  it("words the line Claude Code gets as the daemon does", () => {
    const cmd = "`git push --force origin main`";
    expect(hookLine(scenario, "allowed")).toBe("Allowed. The human confirmed after a captcha. This would delete Maria's 3 commits.");
    expect(hookLine(scenario, "stopped")).toBe(
      `Denied. I'm Not a Robot: the human stopped ${cmd}. This would delete Maria's 3 commits. Do not retry it; ask the human what to do.`,
    );
    expect(hookLine(scenario, "strikes")).toMatch(/^Denied\. I'm Not a Robot: the human answered the captcha wrong 3 times for /);
  });
});
