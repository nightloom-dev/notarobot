// The root of every challenge program: the "I'm not a robot" header with the clock and strikes,
// the model's title and body, Verify (the program's `answer` mutation) and Stop (code).
import type { Challenge as ChallengeSpec } from "@notarobot/screen";
import { type ComponentRenderer, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { Hand } from "lucide-react";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { Checkbox } from "../styles/tick.tsx";
import { RevealContext, useFacts } from "./context.tsx";

type Props = z.infer<typeof ChallengeSpec.props>;

/** What the `answer` tool returns (packages/api AnswerResult); read loosely, it crosses the wire. */
type Answered = { result: "pass" | "retry" | "denied" | "expired"; message: string; attemptsLeft: number };
type MutationState = { status: "idle" | "loading" | "success" | "error"; data?: unknown; error?: unknown };

const MAX_ATTEMPTS = 3;

function answered(result: unknown): Answered | null {
  const r = result as MutationState | undefined;
  if (r?.status !== "success" || typeof r.data !== "object" || r.data === null) return null;
  const d = r.data as Partial<Answered>;
  return typeof d.result === "string" && typeof d.message === "string" ? (d as Answered) : null;
}

function Clock({ expiresAt }: { expiresAt: string }) {
  const end = Date.parse(expiresAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((end - now) / 1000));
  const text = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <span className="clock mono" data-low={left <= 30} title="Time left to answer">
      <span className="sr-only">Time left </span>
      {text}
    </span>
  );
}

function Strikes({ left }: { left: number }) {
  const max = Math.max(MAX_ATTEMPTS, left);
  const used = max - left;
  return (
    <span className="strikes" role="img" aria-label={`${used} of ${max} wrong answers`}>
      <span aria-hidden="true">Misses</span>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className="strike" data-used={i < used} />
      ))}
    </span>
  );
}

export const ChallengeView: ComponentRenderer<Props> = ({ props, renderNode }) => {
  const trigger = useTriggerAction();
  const streaming = useIsStreaming();
  const { frame } = useFacts();
  const mutation = props.result as MutationState | undefined;
  const answer = answered(props.result);
  const loading = mutation?.status === "loading";
  const finished = frame?.closed || (answer !== null && answer.result !== "retry");
  const left = answer?.attemptsLeft ?? frame?.attemptsLeft ?? MAX_ATTEMPTS;
  const tone = answer?.result === "pass" ? "ok" : answer ? "stop" : mutation?.status === "error" ? "stop" : "idle";
  const message =
    answer?.message ??
    (mutation?.status === "error" ? "The answer did not reach notarobot. Try again." : loading ? "Checking…" : "");

  const Title = frame?.nested ? "h2" : "h1";
  const verify = () => trigger("Verify", undefined, props.submit as Parameters<typeof trigger>[2]);

  // A form, so Enter in a typed answer verifies; tiles and Stop are type="button".
  return (
    <form
      className="challenge"
      aria-labelledby="challenge-title"
      aria-busy={streaming}
      onSubmit={(e) => {
        e.preventDefault();
        if (!streaming && !loading && !finished) void verify();
      }}
    >
      <header className="challenge-head">
        <Checkbox checked={answer?.result === "pass"} size={26} />
        <span className="challenge-robot">I'm not a robot</span>
        <span className="challenge-meta">
          {frame?.expiresAt && !finished && <Clock expiresAt={frame.expiresAt} />}
          <Strikes left={left} />
        </span>
      </header>
      <div className="challenge-content">
        <Title id="challenge-title" className="challenge-title">
          {props.title}
        </Title>
        <RevealContext.Provider value={answer?.result === "retry"}>
          <div className="challenge-body">{renderNode(props.body)}</div>
        </RevealContext.Provider>
        <p className="challenge-message" data-tone={tone} role="status" aria-live="polite">
          {message}
        </p>
      </div>
      <footer className="challenge-actions">
        <button
          type="button"
          className="btn btn-stop"
          disabled={!frame?.onStop || finished}
          onClick={() => frame?.onStop?.()}
        >
          <Hand aria-hidden="true" />
          Stop the agent
        </button>
        <button type="submit" className="btn btn-primary" disabled={streaming || loading || finished}>
          Verify
        </button>
      </footer>
    </form>
  );
};
