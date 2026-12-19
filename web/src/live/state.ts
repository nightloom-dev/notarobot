// LiveState from the daemon's SSE events: a pure reducer, so reconnects can replay events safely.
import { DaemonEvents, type ChallengeStatus, type DaemonEvent } from "@notarobot/api";
import type { LiveState } from "./index.ts";

export const initialState: LiveState = { connection: "connecting", paired: true, challenges: [], waiting: 0 };

/** Parses one SSE message; null when the name is unknown or the data does not match its schema. */
export function parseEvent(name: string, data: string): DaemonEvent | null {
  if (!Object.hasOwn(DaemonEvents, name)) return null;
  try {
    const parsed = DaemonEvents[name as keyof typeof DaemonEvents].safeParse(JSON.parse(data));
    return parsed.success ? ({ event: name, data: parsed.data } as DaemonEvent) : null;
  } catch {
    return null;
  }
}

/** The state after one event. A `challenge` replaces the one with its id, so replays are idempotent. */
export function apply(s: LiveState, e: DaemonEvent): LiveState {
  switch (e.event) {
    case "challenge": {
      const i = s.challenges.findIndex((c) => c.id === e.data.id);
      const challenges = i < 0 ? [...s.challenges, e.data] : s.challenges.with(i, e.data);
      return { ...s, challenges };
    }
    case "screen-delta":
      return edit(s, e.data.id, (c) => ({ ...c, screen: { ...c.screen, text: c.screen.text + e.data.text } }));
    case "screen-done":
      return edit(s, e.data.id, (c) => ({ ...c, screen: { ...c.screen, done: true, source: e.data.source } }));
    case "resolved":
      return setStatus(s, e.data.id, e.data.status);
    case "queue":
      return { ...s, waiting: e.data.waiting };
  }
}

/** The status an answer result implies, so the page does not wait for the `resolved` event. */
export function afterAnswer(
  s: LiveState,
  id: string,
  r: { result: "pass" | "retry" | "denied" | "expired"; attemptsLeft: number },
): LiveState {
  const status: ChallengeStatus = r.result === "pass" ? "allowed" : r.result === "retry" ? "open" : r.result;
  return edit(setStatus(s, id, status), id, (c) => ({ ...c, attemptsLeft: r.attemptsLeft }));
}

function setStatus(s: LiveState, id: string, status: ChallengeStatus): LiveState {
  return edit(s, id, (c) => (c.status === "open" ? { ...c, status } : c));
}

function edit(s: LiveState, id: string, fn: (c: LiveState["challenges"][number]) => LiveState["challenges"][number]) {
  const i = s.challenges.findIndex((c) => c.id === id);
  if (i < 0) return s;
  return { ...s, challenges: s.challenges.with(i, fn(s.challenges[i]!)) };
}

/** The challenge on screen: the first one still open. */
export function current(s: LiveState) {
  return s.challenges.find((c) => c.status === "open") ?? null;
}
