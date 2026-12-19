// The challenge store (SPEC §2, §7.2, §8): analysis, the screen, a FIFO queue with one timer per
// challenge, strikes, the minimum solve time, Stop, cancel when the hook goes away, one verdict and
// one log line per challenge (INV-10). The daemon is its only user. Written by stream C.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type {
  AnswerResult,
  ChallengeView,
  DaemonEvent,
  HookRequest,
  HookVerdict,
  LogEntry,
  LogResponse,
} from "../../../packages/api/src/index.ts";
import { answerKey, check, fill, plan, type Answer, type Facts } from "../../../packages/core/src/index.ts";
import { lookupPackages } from "../../../packages/remote/src/index.ts";
import { defaultScreen } from "../../../packages/screen/src/index.ts";
import { analyze, type AnalyzeInput } from "../analyzers/index.ts";

/** The pieces other streams write; tests pass stand-ins. */
export type Logic = {
  analyze: (c: AnalyzeInput, sessionCwd: string, signal: AbortSignal) => Promise<Facts>;
  plan: typeof plan;
  answerKey: typeof answerKey;
  check: typeof check;
  fill: typeof fill;
  defaultScreen: typeof defaultScreen;
};

const realLogic: Logic = {
  analyze: (c, sessionCwd, signal) => {
    const deps = { lookupPackages, now: () => new Date(), signal, sessionCwd };
    return analyze(c, deps);
  },
  plan,
  answerKey,
  check,
  fill,
  defaultScreen,
};

export type Limits = { timeoutMs: number; maxAttempts: number; minSolveMs: number };

/** CHALLENGE_TIMEOUT_S (300), CHALLENGE_MAX_ATTEMPTS (3), CHALLENGE_MIN_SOLVE_MS (1500). */
export const limitsFromEnv = (env: NodeJS.ProcessEnv): Limits => ({
  timeoutMs: (Number(env.CHALLENGE_TIMEOUT_S) || 300) * 1000,
  maxAttempts: Number(env.CHALLENGE_MAX_ATTEMPTS) || 3,
  minSolveMs: Number(env.CHALLENGE_MIN_SOLVE_MS) || 1500,
});

type Status = ChallengeView["status"];

type Live = {
  view: ChallengeView;
  facts: Facts;
  kind: LogEntry["kind"];
  key: ReturnType<typeof answerKey>;
  tiles: number;
  /** The consequence with placeholders filled: "This would delete Maria's 3 commits." */
  consequence: string;
  /** When a phone first got this challenge on screen; the solve time counts from here. */
  shownAt: number | null;
  wrong: number;
  timer: ReturnType<typeof setTimeout>;
  how: "stop" | "strikes" | null;
  settle: (v: HookVerdict) => void;
};

export type Challenges = ReturnType<typeof createChallenges>;

const sentence = (s: string) => (s === "" || /[.!?]$/.test(s) ? s : `${s}.`);

// ponytail: the consequence is read from the program text; ask stream D to return it from
// defaultScreen and lint, then drop this regex.
function consequenceOf(program: string): string {
  const m = /Challenge\(\s*"(?:[^"\\]|\\.)*"\s*,\s*("(?:[^"\\]|\\.)*")/.exec(program);
  return m ? (JSON.parse(m[1]!) as string) : "";
}

export function createChallenges(opts: { limits: Limits; logFile: string; logic?: Logic; now?: () => number }) {
  const { limits, logFile, logic = realLogic, now = Date.now } = opts;
  /** Open challenges, oldest first; the first one is on screen. */
  const queue: Live[] = [];
  const byId = new Map<string, Live>();
  const subscribers = new Set<(e: DaemonEvent) => void>();

  const emit = (e: DaemonEvent) => subscribers.forEach((fn) => fn(e));

  /** Sends the head to `to` (every subscriber by default) and the queue size. */
  function showHead(to = [...subscribers]) {
    const head = queue[0];
    if (head && to.length > 0) {
      head.shownAt ??= now();
      to.forEach((fn) => fn({ event: "challenge", data: head.view }));
    }
    to.forEach((fn) => fn({ event: "queue", data: { waiting: Math.max(0, queue.length - 1) } }));
  }

  function log(entry: Omit<LogEntry, "at">) {
    appendFileSync(logFile, `${JSON.stringify({ ...entry, at: new Date(now()).toISOString() })}\n`, { mode: 0o600 });
  }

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
      expired: `no answer in ${Math.round(limits.timeoutMs / 60_000)} minutes for ${cmd}`,
      cancelled: `the agent gave up on ${cmd}`,
      denied:
        live.how === "stop"
          ? `the human stopped ${cmd}`
          : `the human answered the captcha wrong ${limits.maxAttempts} times for ${cmd}`,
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
        return { verdict: "pass", reason: "nothing at risk" };
      }
      const p = logic.plan(facts);
      const screen = logic.defaultScreen(facts, p);
      const created = now();
      return new Promise<HookVerdict>((settle) => {
        const live: Live = {
          view: {
            id: randomUUID(),
            command: req.command,
            cwd: facts.cwd,
            analyzer: facts.analyzer,
            createdAt: new Date(created).toISOString(),
            expiresAt: new Date(created + limits.timeoutMs).toISOString(),
            attemptsLeft: limits.maxAttempts,
            facts,
            screen: { text: screen.program, done: true, source: "default" },
            status: "open",
          },
          facts,
          kind: screen.choice.kind,
          key: logic.answerKey(facts, p, screen.choice),
          tiles: screen.choice.kind === "select-all" ? screen.choice.tiles.length : 0,
          consequence: logic.fill(consequenceOf(screen.program), facts),
          shownAt: null,
          wrong: 0,
          timer: setTimeout(() => finish(live, "expired"), limits.timeoutMs),
          how: null,
          settle,
        };
        byId.set(live.view.id, live);
        queue.push(live);
        signal.addEventListener("abort", () => finish(live, "cancelled"), { once: true });
        if (queue.length === 1) showHead();
        else emit({ event: "queue", data: { waiting: queue.length - 1 } });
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
      const result = logic.check(live.key, answer, now() - (live.shownAt ?? now()), limits.minSolveMs);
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

    /** `GET /api/log`: newest first, at most `limit` entries; totals over the whole file. */
    log(limit = 50): LogResponse {
      const all: LogEntry[] = existsSync(logFile)
        ? readFileSync(logFile, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as LogEntry)
        : [];
      const saved: LogResponse["totals"]["saved"] = {};
      for (const e of all) if (e.saved) saved[e.saved.unit] = (saved[e.saved.unit] ?? 0) + e.saved.total;
      const asked = all.filter((e) => e.verdict !== "passed");
      return {
        entries: all.reverse().slice(0, limit),
        totals: {
          challenges: asked.length,
          caught: asked.filter((e) => !e.firstTry && (e.verdict === "allowed" || e.verdict === "denied")).length,
          saved,
        },
      };
    },
  };
}
