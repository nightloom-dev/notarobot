// The playground client: recorded scenarios from /scenarios, answers checked in the browser by the
// same core code the daemon uses, the judge's history in local storage, and the two server routes
// (a fresh model screen, a package check) read as server-sent events from a POST.
import {
  ApiError,
  type AnswerResult,
  LogEntry,
  type LogResponse,
  type PlaygroundEvent,
  PlaygroundEvents,
  Scenario,
} from "@notarobot/api";
import { answerKey, check, fill } from "@notarobot/core";
import { z } from "zod";
import type { PlaygroundClient, ToolProvider } from "./index.ts";

const MAX_ATTEMPTS = 3;
export const MIN_SOLVE_MS = 1500;
const LOG_KEY = "notarobot.log";

const ScenarioCard = Scenario.pick({ slug: true, title: true, command: true });

/** An error from a playground route, with its `ApiError` code (`allowance-spent`, `upstream`…). */
export class RouteError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new RouteError("not-found", `${url} answered ${res.status}`);
  return res.json();
}

/** Parses `event:` / `data:` blocks from a fetch body and hands each valid event on. */
async function readEvents(res: Response, onEvent: (e: PlaygroundEvent) => void) {
  if (!res.ok || !res.body) {
    const err = ApiError.safeParse(await res.json().catch(() => null));
    throw err.success
      ? new RouteError(err.data.error.code, err.data.error.message)
      : new RouteError("upstream", `The server answered ${res.status}`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value.replaceAll("\r\n", "\n");
    for (let end = buf.indexOf("\n\n"); end >= 0; end = buf.indexOf("\n\n")) {
      const block = buf.slice(0, end);
      buf = buf.slice(end + 2);
      const name = /^event: ?(.*)$/m.exec(block)?.[1] ?? "message";
      const data = [...block.matchAll(/^data: ?(.*)$/gm)].map((m) => m[1]).join("\n");
      if (!Object.hasOwn(PlaygroundEvents, name)) continue;
      const parsed = PlaygroundEvents[name as keyof typeof PlaygroundEvents].safeParse(JSON.parse(data || "null"));
      if (parsed.success) onEvent({ event: name, data: parsed.data } as PlaygroundEvent);
    }
  }
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function readLog(): LogEntry[] {
  try {
    return LogEntry.array().parse(JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

/** The judge's history, newest first, with the same totals the daemon computes. */
export function localLog(limit = 50): LogResponse {
  const all = readLog();
  const saved: LogResponse["totals"]["saved"] = {};
  for (const e of all) if (e.saved && e.verdict === "denied") saved[e.saved.unit] = (saved[e.saved.unit] ?? 0) + e.saved.total;
  return {
    entries: all.slice(-limit).reverse(),
    totals: {
      challenges: all.filter((e) => e.verdict !== "passed").length,
      caught: all.filter((e) => !e.firstTry && (e.verdict === "allowed" || e.verdict === "denied")).length,
      saved,
    },
  };
}

const sentence = (s: string) => (s === "" || /[.!?]$/.test(s) ? s : `${s}.`);

/**
 * What code made of a screen, for the page around it: the consequence filled from the facts (and
 * split around what is at stake, `3 commits`, so the page can mark it), each placeholder's value, and
 * the answer key as text. `key` is null when the choice does not fit the plan (a screen streaming).
 */
export function explain(scenario: Scenario) {
  const { facts, plan, screen } = scenario;
  const template = screen.consequence ?? "";
  const consequence = sentence(fill(template, facts));
  const placeholders = [...new Set(template.match(/\{(?:n|who|what):[^}]+\}/g))].map((p) => ({ p, value: fill(p, facts) }));
  const m = /\{n:([^}]+)\}(?:[^{]*\{what:\1\})?/.exec(template);
  const stake = m ? fill(m[0], facts) : "";
  const at = stake ? consequence.indexOf(stake) : -1;
  const parts = at < 0 ? [consequence, "", ""] : [consequence.slice(0, at), stake, consequence.slice(at + stake.length)];
  let key: string | null = null;
  try {
    const k = answerKey(facts, plan, screen.choice);
    key = k.kind === "select-all" ? k.ids.join(", ") : k.kind === "type-number" ? k.value.toLocaleString("en-US") : k.text;
  } catch {
    key = null;
  }
  return { consequence, parts: parts as [string, string, string], placeholders, key };
}

/**
 * The line Claude Code gets for a verdict, worded as the daemon words it (local/src/challenges,
 * verdictFor): the playground cannot import the daemon, so this mirrors it.
 */
export function hookLine(scenario: Scenario, how: "allowed" | "stopped" | "strikes"): string {
  const why = explain(scenario).consequence;
  if (how === "allowed") return `Allowed. The human confirmed after a captcha. ${why}`.trim();
  const cmd = `\`${scenario.command}\``;
  const what = how === "stopped" ? `the human stopped ${cmd}` : `the human answered the captcha wrong ${MAX_ATTEMPTS} times for ${cmd}`;
  return ["Denied. I'm Not a Robot:", `${what}.`, why, "Do not retry it; ask the human what to do."].filter(Boolean).join(" ");
}

/** `answer` checks in the browser with the core's answerKey and check; `log` reads local storage. */
export function localTools(scenario: Scenario): ToolProvider {
  const { facts, plan, screen } = scenario;
  const key = answerKey(facts, plan, screen.choice);
  const consequence = sentence(fill(screen.consequence ?? "", facts));
  const target = facts.sets.find((s) => s.id === facts.target);
  const tiles = screen.choice.kind === "select-all" ? screen.choice.tiles.length : 0;
  const shownAt = Date.now();
  let left = MAX_ATTEMPTS;
  let verdict: AnswerResult | null = null;

  const end = (status: "allowed" | "denied", r: AnswerResult) => {
    verdict = r;
    const entry: LogEntry = {
      id: `${scenario.slug}-${shownAt}`,
      at: new Date().toISOString(),
      command: scenario.command,
      analyzer: facts.analyzer,
      kind: screen.choice.kind,
      source: scenario.model === "default" ? "default" : "model",
      solveMs: Date.now() - shownAt,
      firstTry: left === MAX_ATTEMPTS,
      verdict: status,
      saved: status === "denied" && target ? { unit: target.unit, total: target.total } : null,
    };
    localStorage.setItem(LOG_KEY, JSON.stringify([...readLog(), entry].slice(-200)));
    return r;
  };

  return {
    answer: async (args) => {
      if (verdict) return verdict;
      if (args.stop === true) return end("denied", { result: "denied", message: "Stopped. The agent will not run it.", attemptsLeft: left });
      const answer =
        typeof args.typed === "string" ? { typed: args.typed } : { picked: Array.isArray(args.picked) ? args.picked.map(String) : [] };
      const result = check(key, answer, Date.now() - shownAt, MIN_SOLVE_MS);
      if (result.ok) return end("allowed", { result: "pass", message: "Verified. The agent may run it.", attemptsLeft: left });
      left--;
      if (left === 0) return end("denied", { result: "denied", message: `Denied. ${consequence}`.trim(), attemptsLeft: 0 });
      const message =
        result.why === "too-fast"
          ? `Too fast. Nobody reads ${tiles > 0 && target ? `${tiles} ${target.unit}` : "that"} in a second.`
          : `Try again. ${consequence}`.trim();
      return { result: "retry", message, attemptsLeft: left };
    },
    log: async (args) => localLog(typeof args.limit === "number" ? args.limit : undefined),
  };
}

export function playground(): PlaygroundClient {
  return {
    scenarios: async () => z.array(ScenarioCard).parse(await getJson("/scenarios/index.json")),
    load: async (slug) => Scenario.parse(await getJson(`/scenarios/${encodeURIComponent(slug)}.json`)),
    toolProvider: localTools,
    async regenerate(slug, onDelta) {
      let done: z.infer<typeof PlaygroundEvents.done> | null = null;
      await readEvents(await post("/api/screen", { slug }), (e) => {
        if (e.event === "delta") onDelta(e.data.text);
        if (e.event === "done") done = e.data;
        if (e.event === "error") throw new RouteError(e.data.code, e.data.message);
      });
      if (!done) throw new RouteError("upstream", "The screen stream ended early.");
      return done;
    },
    async checkPackages(names, onEvent) {
      await readEvents(await post("/api/package-check", { names }), onEvent);
    },
  };
}
