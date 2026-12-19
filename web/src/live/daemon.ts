// The daemon client: SSE `/api/events` (reconnects when the page becomes visible again, since a
// phone that slept may hold a dead connection), answers and Stop by POST, the log by GET.
import { ApiError, AnswerResult, DaemonEvents, LogResponse } from "@notarobot/api";
import type { DaemonClient, LiveState } from "./index.ts";
import { afterAnswer, apply, initialState, parseEvent } from "./state.ts";

const RETRY_MS = 4000;

async function json(res: Response): Promise<unknown> {
  const body: unknown = await res.json().catch(() => null);
  if (res.ok) return body;
  const err = ApiError.safeParse(body);
  throw new Error(err.success ? err.data.error.message : `notarobot answered ${res.status}`);
}

export function connectDaemon(): DaemonClient {
  let state: LiveState = initialState;
  const listeners = new Set<(s: LiveState) => void>();
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const set = (next: LiveState) => {
    state = next;
    for (const fn of listeners) fn(state);
  };

  function open() {
    clearTimeout(retry);
    source?.close();
    const es = new EventSource("/api/events");
    source = es;
    es.onopen = () => set({ ...state, connection: "open", paired: true });
    for (const name of Object.keys(DaemonEvents)) {
      es.addEventListener(name, (e) => {
        const event = parseEvent(name, (e as MessageEvent<string>).data);
        if (event && es === source) set(apply(state, event));
      });
    }
    es.onerror = () => {
      if (es === source) void probe(es);
    };
  }

  /**
   * EventSource does not say why it failed. One plain request tells a 401 (not paired) from a
   * daemon that is down or failing. The browser retries a dropped stream by itself; a refused one
   * (CLOSED) is retried here while the page is paired.
   */
  async function probe(es: EventSource) {
    let paired = state.paired;
    let up = false;
    try {
      const ctrl = new AbortController();
      const res = await fetch("/api/events", { signal: ctrl.signal });
      ctrl.abort();
      paired = res.status !== 401;
      up = res.ok;
    } catch {
      // Unreachable: the daemon is down.
    }
    if (es !== source) return;
    set({ ...state, connection: up ? "connecting" : "offline", paired });
    if (paired && es.readyState === EventSource.CLOSED) retry = setTimeout(open, RETRY_MS);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") open();
  });
  open();

  async function post(id: string, body: object) {
    const res = await fetch(`/api/challenges/${encodeURIComponent(id)}/answer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = AnswerResult.parse(await json(res));
    set(afterAnswer(state, id, result));
    return result;
  }

  return {
    subscribe(fn) {
      listeners.add(fn);
      fn(state);
      return () => listeners.delete(fn);
    },
    toolProvider: (id) => ({
      answer: (args) =>
        post(
          id,
          typeof args.typed === "string"
            ? { typed: args.typed }
            : { picked: Array.isArray(args.picked) ? args.picked.map(String) : [] },
        ),
      log: async () => LogResponse.parse(await json(await fetch("/api/log"))),
    }),
    stop: (id) => post(id, { stop: true }),
  };
}
