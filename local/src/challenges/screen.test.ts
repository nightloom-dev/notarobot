// The screen step through the store: model deltas to the phone, the 12 s budget, lint failure,
// the stub, the daily allowance, answers before the screen is done. The model is a stand-in.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DaemonEvent } from "../../../packages/api/src/index.ts";
import { classified, PROGRAM, PUSH, RIGHT, standIns } from "./fixtures/push.ts";
import { createChallenges, type Logic, type Settings } from "./index.ts";
import { MODEL_BUDGET_MS, modeFromEnv } from "./screen.ts";

const DEFAULT = "root = Challenge(\"Select all commits you are about to destroy\", \"This would delete {n:lost} commits\", [grid], Action([@Run(answer)]), answer)";
const request = { sessionId: "s", toolUseId: "t", cwd: "/tmp/demo/shop", command: PUSH, classified };
const flush = () => new Promise((done) => setImmediate(done));

let events: DaemonEvent[];
let logFile: string;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  events = [];
  logFile = join(mkdtempSync(join(tmpdir(), "notarobot-screen-")), "log.jsonl");
});
afterEach(() => vi.useRealTimers());

function setup(model: Settings["model"], logic: Partial<Logic> = {}, dailyScreens = 200) {
  const base = standIns();
  const store = createChallenges({
    settings: { timeoutMs: 300_000, maxAttempts: 3, minSolveMs: 0, model, dailyScreens },
    logFile,
    logic: { ...base, defaultScreen: (f, p) => ({ ...base.defaultScreen(f, p), program: DEFAULT }), ...logic },
  });
  store.subscribe((e) => events.push(e));
  return store;
}
const of = <K extends DaemonEvent["event"]>(name: K) =>
  events.filter((e) => e.event === name).map((e) => e.data as Extract<DaemonEvent, { event: K }>["data"]);
const source = () => JSON.parse(readFileSync(logFile, "utf8").trim().split("\n").at(-1)!).source;

it("streams the model's program to the phone in chunks, then screen-done (on)", async () => {
  const store = setup("on");
  void store.open(request, new AbortController().signal);
  await flush();
  const id = of("challenge")[0]!.id;
  expect(of("screen-delta").map((d) => d.text)).toEqual([PROGRAM.slice(0, 100), PROGRAM.slice(100, 200), PROGRAM.slice(200)]);
  expect(of("screen-done")).toEqual([{ id, source: "model" }]);
  expect(of("challenge")).toHaveLength(1);
  store.answer(id, RIGHT);
  expect(source()).toBe("model");
});

it("falls back to the default screen past the 12 s budget, and on lint failure", async () => {
  const hang: Logic["streamScreen"] = (_p, onDelta, signal) => {
    onDelta("root = Chal");
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  };
  const store = setup("on", { streamScreen: hang });
  void store.open(request, new AbortController().signal);
  await flush();
  const id = of("challenge")[0]!.id;
  expect(store.answer(id, RIGHT)).toEqual({ result: "retry", message: "The screen is still loading.", attemptsLeft: 3 });
  vi.advanceTimersByTime(MODEL_BUDGET_MS - 1);
  await flush();
  expect(of("screen-done")).toEqual([]);
  vi.advanceTimersByTime(1);
  await flush();
  expect(of("challenge").at(-1)?.screen).toEqual({ text: DEFAULT, done: true, source: "default" });
  expect(of("screen-done")).toEqual([{ id, source: "default" }]);

  events = [];
  const linted = setup("on", { streamScreen: async () => "root = Challenge(\"Pick 3\")" });
  void linted.open(request, new AbortController().signal);
  await flush();
  expect(of("screen-done").at(-1)?.source).toBe("default");
});

it("streams the default program in chunks with the stub, and calls no model", async () => {
  const streamScreen = vi.fn<Logic["streamScreen"]>();
  setup("stub", { streamScreen }).open(request, new AbortController().signal);
  for (let i = 0; i < 20; i++) await flush();
  expect(of("screen-delta").map((d) => d.text).join("")).toBe(DEFAULT);
  expect(of("screen-delta").length).toBeGreaterThan(3);
  expect(of("screen-done").at(-1)?.source).toBe("default");
  expect(streamScreen).not.toHaveBeenCalled();
});

it("uses default screens once the daily allowance is spent", async () => {
  const streamScreen = vi.fn<Logic["streamScreen"]>(async () => PROGRAM);
  const store = setup("on", { streamScreen }, 1);
  for (let i = 0; i < 2; i++) {
    void store.open({ ...request, toolUseId: `t${i}` }, new AbortController().signal);
    await flush();
    store.answer(of("challenge").at(-1)!.id, { stop: true });
    await flush();
  }
  expect(streamScreen).toHaveBeenCalledTimes(1);
});

it("reads the mode from NOTAROBOT_MODEL and the key", () => {
  expect(modeFromEnv({ NOTAROBOT_MODEL: "stub", ANTHROPIC_API_KEY: "x" })).toBe("stub");
  expect(modeFromEnv({ NOTAROBOT_MODEL: "off", ANTHROPIC_API_KEY: "x" })).toBe("off");
  expect(modeFromEnv({ ANTHROPIC_API_KEY: "x" })).toBe("on");
  expect(modeFromEnv({ NOTAROBOT_MODEL: "on" })).toBe("off");
});
