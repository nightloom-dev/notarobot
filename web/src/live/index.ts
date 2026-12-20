// The web's two data sources: the local daemon (SSE, answer, stop) and the playground (recorded
// scenarios checked in the browser, the two server routes). Written by stream E.
import type { AnswerResult, ChallengeView, PlaygroundEvent, PlaygroundEvents, Scenario } from "@notarobot/api";
import type { z } from "zod";

/** Wire types the screens read (re-exported: screens may not import packages/api). */
export type { AnswerResult, ChallengeView, PlaygroundEvent, Scenario };

/** The `toolProvider` the OpenUI `Renderer` gets: `answer` (Mutation) and `log` (Query). */
export type ToolProvider = Record<string, (args: Record<string, unknown>) => Promise<unknown>>;

/** What the phone shows, rebuilt from the daemon's SSE events. */
export type LiveState = {
  connection: "connecting" | "open" | "offline";
  /** False when the daemon answers 401: the page has no pairing cookie. */
  paired: boolean;
  /** Challenges seen this session, oldest first; the first `open` one is on screen. */
  challenges: ChallengeView[];
  /** Challenges queued behind the one on screen. */
  waiting: number;
};

export type DaemonClient = {
  /** Calls `fn` with every new state; returns the unsubscribe. Reconnects when the page becomes visible. */
  subscribe(fn: (s: LiveState) => void): () => void;
  /** `answer` posts to `/api/challenges/:id/answer`; `log` reads `/api/log`. */
  toolProvider(id: string): ToolProvider;
  /** Stop the agent: posts `{ stop: true }`. */
  stop(id: string): Promise<AnswerResult>;
};

/** Connects to the daemon that served this page (same origin, paired cookie). */
export { connectDaemon } from "./daemon.ts";
/** The challenge on screen: the first one still open, or null. */
export { current as currentChallenge } from "./state.ts";

export type ScenarioCard = Pick<Scenario, "slug" | "title" | "command">;

export type PlaygroundClient = {
  scenarios(): Promise<ScenarioCard[]>;
  load(slug: string): Promise<Scenario>;
  /** `answer` checks in the browser with the core's answerKey and check; `log` reads local storage. */
  toolProvider(scenario: Scenario): ToolProvider;
  /** `POST /api/screen`: streams a fresh model screen for the scenario's facts. */
  regenerate(slug: string, onDelta: (text: string) => void): Promise<z.infer<typeof PlaygroundEvents.done>>;
  /** `POST /api/package-check`: facts from the registry and Monid, then a streamed screen. */
  checkPackages(names: string[], onEvent: (e: PlaygroundEvent) => void): Promise<void>;
};

export { explain, hookLine, localLog, MIN_SOLVE_MS, playground, RouteError } from "./playground.ts";
