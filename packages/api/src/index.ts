// The wire contracts: hook ⇄ daemon (loopback), phone ⇄ daemon, playground ⇄ server, scenario
// files. Every schema has a type of the same name (`z.infer`). Written by stream D.
import { z } from "zod";
import { AnalyzerName, Classified, Facts, Kind, Plan, ScreenChoice, Unit } from "./core.ts";

export * from "./core.ts";

const id = z.string().min(1);
/** ISO 8601 time. */
const time = z.string();

// ---- hook ⇄ daemon: POST /hook/challenge, loopback only, held open until a verdict ----

export const HookRequest = z.object({
  sessionId: z.string(),
  toolUseId: z.string(),
  /** Set when the call comes from a subagent. */
  agentId: z.string().optional(),
  cwd: z.string(),
  /** The Bash command as the agent typed it. */
  command: z.string(),
  classified: Classified,
});
export type HookRequest = z.infer<typeof HookRequest>;

/** `pass`: nothing at risk, print nothing. `allow` / `deny`: print the decision with `reason`. */
export const HookVerdict = z.object({
  verdict: z.enum(["pass", "allow", "deny"]),
  reason: z.string(),
  /** `additionalContext` for Claude, sent with `allow`. */
  context: z.string().optional(),
});
export type HookVerdict = z.infer<typeof HookVerdict>;

// ---- phone ⇄ daemon ----

export const ScreenSource = z.enum(["model", "default"]);
export type ScreenSource = z.infer<typeof ScreenSource>;

export const ChallengeStatus = z.enum(["open", "allowed", "denied", "expired", "cancelled"]);
export type ChallengeStatus = z.infer<typeof ChallengeStatus>;

export const ChallengeView = z.object({
  id,
  command: z.string(),
  cwd: z.string(),
  analyzer: AnalyzerName,
  createdAt: time,
  expiresAt: time,
  attemptsLeft: z.number().int().nonnegative(),
  facts: Facts,
  /** The OpenUI program so far; `done` once streaming ended (model) or at once (default). */
  screen: z.object({ text: z.string(), done: z.boolean(), source: ScreenSource }),
  status: ChallengeStatus,
});
export type ChallengeView = z.infer<typeof ChallengeView>;

/** SSE `GET /api/events` (paired cookie): one schema per event name; `data` is the JSON. */
export const DaemonEvents = {
  challenge: ChallengeView,
  /** `text` is the next chunk of the program, not the program so far: the page appends it to `screen.text`. */
  "screen-delta": z.object({ id, text: z.string() }),
  "screen-done": z.object({ id, source: ScreenSource }),
  resolved: z.object({ id, status: ChallengeStatus }),
  queue: z.object({ waiting: z.number().int().nonnegative() }),
};
export type DaemonEvent = {
  [K in keyof typeof DaemonEvents]: { event: K; data: z.infer<(typeof DaemonEvents)[K]> };
}[keyof typeof DaemonEvents];

/** `POST /api/challenges/:id/answer` takes an `Answer` and returns this. */
export const AnswerResult = z.object({
  result: z.enum(["pass", "retry", "denied", "expired"]),
  /** "Try again. This would delete Maria's 3 commits." on retry. */
  message: z.string(),
  attemptsLeft: z.number().int().nonnegative(),
});
export type AnswerResult = z.infer<typeof AnswerResult>;

/** One line of `log.jsonl` (INV-10): every challenge ends in exactly one. */
export const LogEntry = z.object({
  id,
  at: time,
  command: z.string(),
  analyzer: AnalyzerName,
  /** Null when the command passed with nothing at risk. */
  kind: Kind.nullable(),
  source: ScreenSource.nullable(),
  /** From first render to the final answer; null when nobody answered. */
  solveMs: z.number().nonnegative().nullable(),
  firstTry: z.boolean(),
  verdict: z.enum(["allowed", "denied", "expired", "cancelled", "passed"]),
  /** What a denial kept from being lost. */
  saved: z.object({ unit: Unit, total: z.number().int().nonnegative() }).nullable(),
});
export type LogEntry = z.infer<typeof LogEntry>;

/** `GET /api/log`. */
export const LogResponse = z.object({
  entries: z.array(LogEntry),
  totals: z.object({
    challenges: z.number().int().nonnegative(),
    /** Wrong answers that a later right answer or a Stop followed. */
    caught: z.number().int().nonnegative(),
    saved: z.partialRecord(Unit, z.number().int().nonnegative()),
  }),
});
export type LogResponse = z.infer<typeof LogResponse>;

/** `GET /pair?t=<token>` sets the HttpOnly, SameSite=Strict cookie and redirects (302) to `/`. */
export const PairQuery = z.object({ t: z.string().min(1) });
export type PairQuery = z.infer<typeof PairQuery>;

// ---- playground ⇄ server ----

/** A recorded challenge in `web/public/scenarios/<slug>.json`. */
export const Scenario = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string(),
  /** The terminal line the agent typed. */
  command: z.string(),
  facts: Facts,
  plan: Plan,
  /** The OpenUI program and what it asks, as `lint` read it. */
  /** `consequence`: the template the screen states (`fill` it with the facts); optional for screens built before it. */
  screen: z.object({ program: z.string(), choice: ScreenChoice, consequence: z.string().optional() }),
  recordedAt: time,
  model: z.string(),
});
export type Scenario = z.infer<typeof Scenario>;

/** `POST /api/screen`: a fresh model screen for a recorded scenario's facts. */
export const ScreenRequest = z.object({ slug: Scenario.shape.slug });
export type ScreenRequest = z.infer<typeof ScreenRequest>;

/** npm's rule for new package names, scoped or not. */
const npmName = z
  .string()
  .max(214)
  .regex(/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/);

/** `POST /api/package-check`: up to 3 names. */
export const PackageCheckRequest = z.object({ names: z.array(npmName).min(1).max(3) });
export type PackageCheckRequest = z.infer<typeof PackageCheckRequest>;

/** Both playground routes answer `text/event-stream` with these events. */
export const PlaygroundEvents = {
  facts: z.object({ facts: Facts, plan: Plan }),
  /** The next chunk of the model's program; the page appends it. `done.program` is the screen to keep. */
  delta: z.object({ text: z.string() }),
  /** The server always sends `consequence`; optional so stand-ins written before it still type-check. */
  done: z.object({ program: z.string(), choice: ScreenChoice, consequence: z.string().optional(), source: ScreenSource }),
  error: z.object({ code: z.string(), message: z.string() }),
};
export type PlaygroundEvent = {
  [K in keyof typeof PlaygroundEvents]: { event: K; data: z.infer<(typeof PlaygroundEvents)[K]> };
}[keyof typeof PlaygroundEvents];

/** `GET /api/health`. `allowance`: what is left today for all visitors; null before the limits exist. */
export const Health = z.object({
  ok: z.boolean(),
  /** Whether the model key is set (never the key). */
  model: z.boolean(),
  monid: z.boolean(),
  allowance: z.object({ screens: z.number().int(), packages: z.number().int() }).nullable(),
  /** The one origin whose POST requests the server accepts. */
  origin: z.string(),
});
export type Health = z.infer<typeof Health>;

// ---- errors, every JSON route ----

export const ErrorCode = z.enum([
  "allowance-spent",
  "bad-request",
  "upstream",
  "forbidden-origin",
  "unpaired",
  "not-found",
  "method-not-allowed",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ApiError = z.object({ error: z.object({ code: ErrorCode, message: z.string() }) });
export type ApiError = z.infer<typeof ApiError>;
