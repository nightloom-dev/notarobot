// The challenge store (SPEC §2, §7.2, §8): analysis, the screen, a FIFO queue with one timer per
// challenge, strikes, the minimum solve time, Stop, cancel when the hook goes away, one verdict and
// one log line per challenge (INV-10). The daemon is its only user. Written by stream C.
import { randomUUID } from "node:crypto";
import type {
  AnswerResult,
  ChallengeView,
  DaemonEvent,
  HookRequest,
  HookVerdict,
  LogEntry,
} from "../../../packages/api/src/index.ts";
import { answerKey, brief, check, fill, plan, type Answer, type Facts, type Plan } from "../../../packages/core/src/index.ts";
import { lookupPackages, streamScreen } from "../../../packages/remote/src/index.ts";
import { defaultScreen, lint, promptFor } from "../../../packages/screen/src/index.ts";
import { analyze, type AnalyzeInput } from "../analyzers/index.ts";
import { appendLog, readLog } from "./log.ts";
import { modeFromEnv, screenWriter, type Mode, type ScreenLogic } from "./screen.ts";

/** The pieces other streams write; tests pass stand-ins. */
export type Logic = ScreenLogic & {
  analyze: (c: AnalyzeInput, sessionCwd: string, signal: AbortSignal) => Promise<Facts>;
  plan: typeof plan;
  answerKey: typeof answerKey;
  check: typeof check;
  fill: typeof fill;
};

const realLogic: Logic = {
  analyze: (c, sessionCwd, signal) => analyze(c, { lookupPackages, now: () => new Date(), signal, sessionCwd }),
  plan,
  answerKey,
  check,
  fill,
  brief,
  promptFor,
  streamScreen,
  lint,
  defaultScreen,
};

export type Settings = { timeoutMs: number; maxAttempts: number; minSolveMs: number; model: Mode; dailyScreens: number };

/** CHALLENGE_TIMEOUT_S (300), CHALLENGE_MAX_ATTEMPTS (3), CHALLENGE_MIN_SOLVE_MS (1500), NOTAROBOT_MODEL, DAILY_SCREEN_LIMIT_LOCAL (200). */
export const settingsFromEnv = (env: NodeJS.ProcessEnv): Settings => ({
  timeoutMs: (Number(env.CHALLENGE_TIMEOUT_S) || 300) * 1000,
  maxAttempts: Number(env.CHALLENGE_MAX_ATTEMPTS) || 3,
  minSolveMs: Number(env.CHALLENGE_MIN_SOLVE_MS) || 1500,
  model: modeFromEnv(env),
  dailyScreens: Number(env.DAILY_SCREEN_LIMIT_LOCAL) || 200,
});

type Status = ChallengeView["status"];

type Live = {
  view: ChallengeView;
  facts: Facts;
  /** Null until the screen is written. */
  key: ReturnType<typeof answerKey> | null;
  kind: LogEntry["kind"];
  tiles: number;
  /** The consequence with placeholders filled: "This would delete Maria's 3 commits." */
  consequence: string;
  /** When a phone first had the finished screen; the solve time counts from here. */
  shownAt: number | null;
  wrong: number;
  timer: ReturnType<typeof setTimeout>;
  how: "stop" | "strikes" | null;
  /** Why no screen could be built, when none could. */
  error: string | null;
  settle: (v: HookVerdict) => void;
};

export type Challenges = ReturnType<typeof createChallenges>;

const sentence = (s: string) => (s === "" || /[.!?]$/.test(s) ? s : `${s}.`);

/** SPEC §3: an install of names npm does not have passes, with a word to Claude (no decision). */
function missingPackages(facts: Facts): string | undefined {
  if (facts.analyzer !== "npm-install") return undefined;
  const ids = facts.sets.find((s) => s.id === "missing")?.factIds ?? [];
  const names = facts.facts.flatMap((f) => (f.kind === "package" && !f.exists && ids.includes(f.id) ? [f.name] : []));
  if (names.length === 0) return undefined;
  const list = names.join(", ");
  return names.length === 1
    ? `npm has no package named ${list}; it may be a made-up name.`
    : `npm has no packages named ${list}; they may be made-up names.`;
}

export function createChallenges(opts: { settings: Settings; logFile: string; logic?: Logic; now?: () => number }) {
  const { settings, logFile, logic = realLogic, now = Date.now } = opts;
  const write = screenWriter(logic, settings.model, settings.dailyScreens, now);
  /** Open challenges, oldest first; the first one is on screen. */
  const queue: Live[] = [];
  const byId = new Map<string, Live>();
  const subscribers = new Set<(e: DaemonEvent) => void>();

  const emit = (e: DaemonEvent) => subscribers.forEach((fn) => fn(e));

  /** Sends the head to `to` (every subscriber by default) and the queue size. */
  function showHead(to = [...subscribers]) {
    const head = queue[0];
    if (head && to.length > 0) {
      if (head.view.screen.done) head.shownAt ??= now();
      to.forEach((fn) => fn({ event: "challenge", data: head.view }));
    }
    to.forEach((fn) => fn({ event: "queue", data: { waiting: Math.max(0, queue.length - 1) } }));
  }

  const log = (entry: Omit<LogEntry, "at">) => appendLog(logFile, { ...entry, at: new Date(now()).toISOString() });

  function verdictFor(live: Live, status: Exclude<Status, "open">): HookVerdict {
    const why = sentence(live.consequence);
    if (status === "allowed")
      return {
        verdict: "allow",
        reason: `Solved captcha. ${why}`.trim(),
        context: `The human confirmed after a captcha. ${why}`.trim(),
      };
    const cmd = `\`${live.view.command}\``;
    const what = {
      expired: `no answer in ${Math.round(settings.timeoutMs / 60_000)} minutes for ${cmd}`,
      cancelled: `the agent gave up on ${cmd}`,
      denied: live.error
        ? `could not build a captcha for ${cmd} (${live.error}), so it is blocked`
        : live.how === "stop"
          ? `the human stopped ${cmd}`
          : `the human answered the captcha wrong ${settings.maxAttempts} times for ${cmd}`,
    }[status];
    const reason = [`I'm Not a Robot: ${what}.`, why, "Do not retry it; ask the human what to do."];
    return { verdict: "deny", reason: reason.filter(Boolean).join(" ") };
  }

  /** Ends a challenge once: verdict to the hook, `resolved` to the phone, one log line (INV-10). */
  function finish(live: Live, status: Exclude<Status, "open">) {
    if (live.view.status !== "open") return;
    live.view.status = status;
    clearTimeout(live.timer);
    queue.splice(queue.indexOf(live), 1);
    const answered = status === "allowed" || (status === "denied" && live.how !== null);
    const target = live.facts.sets.find((s) => s.id === live.facts.target);
    log({
      id: live.view.id,
      command: live.view.command,
      analyzer: live.view.analyzer,
      kind: live.kind,
      source: live.view.screen.source,
      solveMs: answered && live.shownAt !== null ? now() - live.shownAt : null,
      firstTry: live.wrong === 0,
      verdict: status,
      saved: (status === "denied" || status === "expired") && target ? { unit: target.unit, total: target.total } : null,
    });
    emit({ event: "resolved", data: { id: live.view.id, status } });
    showHead();
    live.settle(verdictFor(live, status));
  }

  /** Writes the screen (streamed to the phone while it is on screen), then the answer key. */
  async function build(live: Live, p: Plan, signal: AbortSignal) {
    const id = live.view.id;
    const onDelta = (text: string) => {
      live.view.screen.text += text;
      if (queue[0] === live) emit({ event: "screen-delta", data: { id, text } });
    };
    try {
      const screen = await write(live.facts, p, onDelta, signal);
      if (live.view.status !== "open") return;
      live.key = logic.answerKey(live.facts, p, screen.choice);
      live.kind = screen.choice.kind;
      live.tiles = screen.choice.kind === "select-all" ? screen.choice.tiles.length : 0;
      live.consequence = logic.fill(screen.consequence, live.facts);
      const replaced = live.view.screen.text !== screen.program;
      live.view.screen = { text: screen.program, done: true, source: screen.source };
      if (queue[0] !== live) return;
      if (subscribers.size > 0) live.shownAt ??= now();
      if (replaced) emit({ event: "challenge", data: live.view }); // the default screen replaces a failed stream
      emit({ event: "screen-done", data: { id, source: screen.source } });
    } catch (err) {
      console.error("notarobot: no screen:", err);
      live.error = (err as Error).message;
      finish(live, "denied");
    }
  }

  return {
    /** Analyses the command and, if something is at risk, waits for the human. Aborting = cancelled. */
    async open(req: HookRequest, signal: AbortSignal): Promise<HookVerdict> {
      const c = req.classified;
      if (c.kind !== "check" && c.kind !== "unknown-danger") throw new Error(`nothing to check: ${c.kind}`);
      const facts = await logic.analyze(c, req.cwd, signal);
      const base = { command: req.command, analyzer: facts.analyzer, firstTry: true, solveMs: null, saved: null };
      if (signal.aborted) {
        log({ ...base, id: randomUUID(), kind: null, source: null, verdict: "cancelled" });
        return { verdict: "deny", reason: "I'm Not a Robot: the agent gave up." };
      }
      if (facts.atRisk === 0) {
        log({ ...base, id: randomUUID(), kind: null, source: null, verdict: "passed" });
        return { verdict: "pass", reason: "nothing at risk", context: missingPackages(facts) };
      }
      const p = logic.plan(facts);
      const created = now();
      return new Promise<HookVerdict>((settle) => {
        const live: Live = {
          view: {
            id: randomUUID(),
            command: req.command,
            cwd: facts.cwd,
            analyzer: facts.analyzer,
            createdAt: new Date(created).toISOString(),
            expiresAt: new Date(created + settings.timeoutMs).toISOString(),
            attemptsLeft: settings.maxAttempts,
            facts,
            screen: { text: "", done: false, source: settings.model === "on" ? "model" : "default" },
            status: "open",
          },
          facts,
          key: null,
          kind: null,
          tiles: 0,
          consequence: "",
          shownAt: null,
          wrong: 0,
          timer: setTimeout(() => finish(live, "expired"), settings.timeoutMs),
          how: null,
          error: null,
          settle,
        };
        byId.set(live.view.id, live);
        queue.push(live);
        signal.addEventListener("abort", () => finish(live, "cancelled"), { once: true });
        if (queue.length === 1) showHead();
        else emit({ event: "queue", data: { waiting: queue.length - 1 } });
        void build(live, p, signal);
      });
    },

    /** One answer from the phone; undefined when the id is unknown. */
    answer(id: string, answer: Answer): AnswerResult | undefined {
      const live = byId.get(id);
      if (!live) return undefined;
      const left = () => live.view.attemptsLeft;
      const status = live.view.status;
      if (status !== "open") {
        const message = status === "cancelled" ? "The agent gave up." : `This challenge is already ${status}.`;
        return { result: status === "allowed" ? "pass" : status === "denied" ? "denied" : "expired", message, attemptsLeft: left() };
      }
      if ("stop" in answer) {
        live.how = "stop";
        finish(live, "denied");
        return { result: "denied", message: "Stopped. The agent will not run it.", attemptsLeft: left() };
      }
      if (!live.key) return { result: "retry", message: "The screen is still loading.", attemptsLeft: left() };
      const result = logic.check(live.key, answer, now() - (live.shownAt ?? now()), settings.minSolveMs);
      if (result.ok) {
        finish(live, "allowed");
        return { result: "pass", message: "Verified. The agent may run it.", attemptsLeft: left() };
      }
      live.wrong++;
      live.view.attemptsLeft--;
      if (left() === 0) {
        live.how = "strikes";
        finish(live, "denied");
        return { result: "denied", message: `Denied. ${sentence(live.consequence)}`.trim(), attemptsLeft: 0 };
      }
      const unit = live.facts.sets.find((s) => s.id === live.facts.target)?.unit ?? "items";
      const message =
        result.why === "too-fast"
          ? `Too fast. Nobody reads ${live.tiles > 0 ? `${live.tiles} ${unit}` : "that"} in a second.`
          : `Try again. ${sentence(live.consequence)}`.trim();
      return { result: "retry", message, attemptsLeft: left() };
    },

    /** Adds an SSE listener and sends it the challenge on screen and the queue size. */
    subscribe(fn: (e: DaemonEvent) => void): () => void {
      subscribers.add(fn);
      showHead([fn]);
      return () => subscribers.delete(fn);
    },

    /** `GET /api/log`. */
    log: (limit?: number) => readLog(logFile, limit),
  };
}
