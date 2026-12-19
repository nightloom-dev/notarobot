// Writes one challenge screen (SPEC §2 "Model", §7.2): the model streamed with a 12 s budget and
// linted, the stub (the default program in chunks, no network), or the default screen. Any failure,
// a missing key or the spent daily allowance gives the default screen.
import type { brief, Facts, Plan, ScreenChoice } from "../../../packages/core/src/index.ts";
import type { streamScreen } from "../../../packages/remote/src/index.ts";
import type { defaultScreen, lint, promptFor } from "../../../packages/screen/src/index.ts";

export type ScreenLogic = {
  brief: typeof brief;
  promptFor: typeof promptFor;
  streamScreen: typeof streamScreen;
  lint: typeof lint;
  defaultScreen: typeof defaultScreen;
};

/** `on`: the model; `off`: default screens only; `stub`: the default program streamed in chunks. */
export type Mode = "on" | "off" | "stub";

export type Written = { program: string; choice: ScreenChoice; consequence: string; source: "model" | "default" };

export const MODEL_BUDGET_MS = 12_000;
const CHUNK = 24;

/** NOTAROBOT_MODEL; unset means the model when ANTHROPIC_API_KEY is set, else default screens. */
export function modeFromEnv(env: NodeJS.ProcessEnv): Mode {
  const mode = env.NOTAROBOT_MODEL;
  if (mode === "off" || mode === "stub") return mode;
  return env.ANTHROPIC_API_KEY ? "on" : "off";
}

/** A writer with its own daily allowance of model screens (DAILY_SCREEN_LIMIT_LOCAL, INV-13). */
export function screenWriter(logic: ScreenLogic, mode: Mode, dailyLimit: number, now: () => number) {
  // ponytail: the allowance is counted in memory, so a restart resets it; a file if that matters.
  let day = "";
  let used = 0;

  return async function write(facts: Facts, plan: Plan, onDelta: (text: string) => void, signal: AbortSignal): Promise<Written> {
    const fallback = (): Written => ({ ...logic.defaultScreen(facts, plan), source: "default" });
    if (mode === "off") return fallback();
    if (mode === "stub") {
      const screen = fallback();
      for (let i = 0; i < screen.program.length && !signal.aborted; i += CHUNK) {
        onDelta(screen.program.slice(i, i + CHUNK));
        await new Promise((done) => setImmediate(done)); // one SSE event per chunk
      }
      return screen;
    }
    const today = new Date(now()).toISOString().slice(0, 10);
    if (today !== day) [day, used] = [today, 0];
    if (used >= dailyLimit) return fallback();
    used++;
    const budget = new AbortController();
    const timer = setTimeout(() => budget.abort(new Error("over the 12 s budget")), MODEL_BUDGET_MS);
    try {
      const prompt = logic.promptFor(logic.brief(facts), plan);
      const program = await logic.streamScreen(prompt, onDelta, AbortSignal.any([budget.signal, signal]));
      const linted = logic.lint(program, facts, plan);
      if (linted.ok) return { program, choice: linted.choice, consequence: linted.consequence, source: "model" };
      console.error(`notarobot: model screen failed lint: ${linted.errors.join("; ")}`);
    } catch (err) {
      console.error(`notarobot: model screen failed: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    return fallback();
  };
}
