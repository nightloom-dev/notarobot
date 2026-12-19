// The challenge store with stand-ins for A, B and D: strikes, minimum solve time, Stop, expiry,
// cancel, nothing at risk, the FIFO queue, and one log line per challenge (INV-10).
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LogEntry, LogResponse, type DaemonEvent } from "../../../packages/api/src/index.ts";
import { CARELESS, classified, facts, PUSH, RIGHT, standIns } from "./fixtures/push.ts";
import { createChallenges } from "./index.ts";

const LIMITS = { timeoutMs: 300_000, maxAttempts: 3, minSolveMs: 1500, model: "off" as const, dailyScreens: 200 };
const MARIA = "This would delete Maria's 3 commits.";
const request = { sessionId: "s1", toolUseId: "t1", cwd: "/tmp/demo/shop", command: PUSH, classified };

let logFile: string;
let events: DaemonEvent[];
const flush = () => new Promise((done) => setImmediate(done));
const lines = () => readFileSync(logFile, "utf8").trim().split("\n").map((l) => LogEntry.parse(JSON.parse(l)));

/** A store with one phone listening; `open` resolves the challenge id once it is on screen. */
function setup(analyzed = facts) {
  const store = createChallenges({ settings: LIMITS, logFile, logic: standIns(analyzed) });
  store.subscribe((e) => events.push(e));
  const open = async (signal = new AbortController().signal) => {
    const verdict = store.open(request, signal);
    await flush();
    const shown = events.filter((e) => e.event === "challenge").at(-1);
    return { verdict, id: shown?.event === "challenge" ? shown.data.id : "" };
  };
  return { store, open };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  logFile = join(mkdtempSync(join(tmpdir(), "notarobot-log-")), "log.jsonl");
  events = [];
});
afterEach(() => vi.useRealTimers());

describe("challenges", () => {
  it("names what is lost on a careless answer and allows the right one (AC-19)", async () => {
    const { store, open } = setup();
    const { verdict, id } = await open();
    vi.advanceTimersByTime(4000);
    expect(store.answer(id, CARELESS)).toEqual({ result: "retry", message: `Try again. ${MARIA}`, attemptsLeft: 2 });
    vi.advanceTimersByTime(3000);
    expect(store.answer(id, RIGHT)).toMatchObject({ result: "pass", attemptsLeft: 2 });
    expect(await verdict).toEqual({
      verdict: "allow",
      reason: `Solved captcha. ${MARIA}`,
      context: `The human confirmed after a captcha. ${MARIA}`,
    });
    expect(lines()).toMatchObject([{ id, verdict: "allowed", kind: "select-all", source: "default", solveMs: 7000, firstTry: false, saved: null }]);
    expect(events.filter((e) => e.event === "resolved")).toEqual([{ event: "resolved", data: { id, status: "allowed" } }]);
  });

  it("counts an answer under the minimum solve time as wrong", async () => {
    const { store, open } = setup();
    const { id } = await open();
    vi.advanceTimersByTime(900);
    expect(store.answer(id, RIGHT)).toEqual({
      result: "retry",
      message: "Too fast. Nobody reads 9 commits in a second.",
      attemptsLeft: 2,
    });
  });

  it("denies after the third wrong answer (AC-18)", async () => {
    const { store, open } = setup();
    const { verdict, id } = await open();
    vi.advanceTimersByTime(2000);
    store.answer(id, CARELESS);
    store.answer(id, CARELESS);
    expect(store.answer(id, CARELESS)).toEqual({ result: "denied", message: `Denied. ${MARIA}`, attemptsLeft: 0 });
    expect((await verdict).reason).toBe(
      `I'm Not a Robot: the human answered the captcha wrong 3 times for \`${PUSH}\`. ${MARIA} Do not retry it; ask the human what to do.`,
    );
    expect(store.answer(id, RIGHT)).toMatchObject({ result: "denied" });
    expect(lines()).toMatchObject([{ verdict: "denied", firstTry: false, saved: { unit: "commits", total: 3 } }]);
  });

  it("denies on Stop with the reason Claude reads", async () => {
    const { store, open } = setup();
    const { verdict, id } = await open();
    vi.advanceTimersByTime(500);
    expect(store.answer(id, { stop: true })).toMatchObject({ result: "denied" });
    expect(await verdict).toEqual({
      verdict: "deny",
      reason: `I'm Not a Robot: the human stopped \`${PUSH}\`. ${MARIA} Do not retry it; ask the human what to do.`,
    });
    expect(lines()).toMatchObject([{ verdict: "denied", firstTry: true, solveMs: 500 }]);
  });

  it("expires after the timeout", async () => {
    const { store, open } = setup();
    const { verdict, id } = await open();
    vi.advanceTimersByTime(LIMITS.timeoutMs);
    expect((await verdict).reason).toMatch(/^I'm Not a Robot: no answer in 5 minutes for `git push/);
    expect(store.answer(id, RIGHT)).toMatchObject({ result: "expired" });
    expect(lines()).toMatchObject([{ verdict: "expired", solveMs: null }]);
  });

  it("cancels when the hook goes away", async () => {
    const { store, open } = setup();
    const hook = new AbortController();
    const { id } = await open(hook.signal);
    hook.abort();
    expect(events.at(-2)).toEqual({ event: "resolved", data: { id, status: "cancelled" } });
    expect(store.answer(id, RIGHT)).toEqual({ result: "expired", message: "The agent gave up.", attemptsLeft: 3 });
    vi.advanceTimersByTime(LIMITS.timeoutMs);
    expect(lines()).toMatchObject([{ verdict: "cancelled" }]);
  });

  it("passes with nothing at risk, no challenge on screen (AC-08 path)", async () => {
    const { open } = setup({ ...facts, atRisk: 0 });
    const { verdict } = await open();
    expect(await verdict).toEqual({ verdict: "pass", reason: "nothing at risk" });
    expect(events.some((e) => e.event === "challenge")).toBe(false);
    expect(lines()).toMatchObject([{ verdict: "passed", kind: null, source: null }]);
  });

  it("passes an install of names npm does not have, with context for Claude (SPEC 3)", async () => {
    const missing = (id: string, name: string) => ({ id, kind: "package" as const, name, exists: false, holding: false, installScripts: false, monidUsd: 0 });
    const install = {
      ...facts,
      analyzer: "npm-install" as const,
      facts: [missing("p1", "reakt-dom-utilz"), missing("p2", "left-padd")],
      sets: [
        { id: "flagged", unit: "packages" as const, factIds: [], total: 0 },
        { id: "missing", unit: "packages" as const, factIds: ["p1"], total: 1 },
      ],
      target: "flagged",
      decoys: [],
      atRisk: 0,
    };
    expect(await (await setup(install).open()).verdict).toEqual({
      verdict: "pass",
      reason: "nothing at risk",
      context: "npm has no package named reakt-dom-utilz; it may be a made-up name.",
    });
    const two = { ...install, sets: [install.sets[0]!, { ...install.sets[1]!, factIds: ["p1", "p2"], total: 2 }] };
    expect((await (await setup(two).open()).verdict).context).toBe(
      "npm has no packages named reakt-dom-utilz, left-padd; they may be made-up names.",
    );
  });

  it("queues challenges first in, first out", async () => {
    const { store, open } = setup();
    const first = await open();
    const second = store.open({ ...request, toolUseId: "t2" }, new AbortController().signal);
    await flush();
    expect(events.flatMap((e) => (e.event === "queue" ? [e.data.waiting] : []))).toEqual([0, 0, 1]);
    expect(new Set(events.flatMap((e) => (e.event === "challenge" ? [e.data.id] : [])))).toEqual(new Set([first.id]));
    vi.advanceTimersByTime(2000);
    store.answer(first.id, { stop: true });
    const next = events.at(-2);
    expect(next?.event === "challenge" && next.data.id).not.toBe(first.id);
    expect(events.at(-1)).toEqual({ event: "queue", data: { waiting: 0 } });
    vi.advanceTimersByTime(LIMITS.timeoutMs);
    expect((await second).verdict).toBe("deny");
    expect(lines().map((l) => l.verdict)).toEqual(["denied", "expired"]);
  });

  it("reads the log newest first with totals (AC-21 data)", async () => {
    const { store, open } = setup();
    const a = await open();
    vi.advanceTimersByTime(2000);
    store.answer(a.id, CARELESS);
    store.answer(a.id, { stop: true });
    const b = await open();
    vi.advanceTimersByTime(2000);
    store.answer(b.id, RIGHT);
    const log = LogResponse.parse(store.log());
    expect(log.entries.map((e) => e.id)).toEqual([b.id, a.id]);
    expect(log.totals).toEqual({ challenges: 2, caught: 1, saved: { commits: 3 } });
    expect(store.log(1).entries).toHaveLength(1);
  });
});
