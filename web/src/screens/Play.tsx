// One playable challenge in the playground: the program on its facts, answers checked in the
// browser by the core, Stop and three strikes as on the phone, then the verdict Claude Code would get.
import { Hand, RotateCcw, TimerOff } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { AnswerResult, PlaygroundClient, Scenario, ToolProvider } from "../live/index.ts";
import { Checkbox } from "../styles/tick.tsx";
import { CommandPanel, Stage } from "./ChallengeScreen.tsx";

function Verdict(props: { result: AnswerResult; onAgain: () => void; next?: ReactNode }) {
  const { result } = props;
  const allowed = result.result === "pass";
  const strikes = result.result === "denied" && result.attemptsLeft === 0;
  return (
    <section className="challenge play-verdict" data-status={allowed ? "allowed" : "denied"} aria-labelledby="verdict-title">
      <div className="challenge-content">
        <div className="state-mark">
          {allowed ? <Checkbox checked size={44} /> : strikes ? <TimerOff aria-hidden="true" /> : <Hand aria-hidden="true" />}
        </div>
        <h1 id="verdict-title" className="challenge-title">
          {allowed ? "You read it. The command runs." : strikes ? "Three wrong answers. Denied." : "Stopped."}
        </h1>
        <p className="challenge-detail">{result.message}</p>
        <p className="challenge-detail">
          {allowed
            ? "Claude Code would get allow, with what you confirmed as context."
            : "Claude Code would get deny with the reason, and ask you what to do instead."}
        </p>
      </div>
      <footer className="challenge-actions">
        <button type="button" className="btn" onClick={props.onAgain}>
          <RotateCcw aria-hidden="true" />
          Try it again
        </button>
        {props.next}
      </footer>
    </section>
  );
}

export function Play(props: {
  scenario: Scenario;
  /** False while a fresh program streams in. */
  done: boolean;
  client: PlaygroundClient;
  /** A link to the next thing to try, shown with the verdict. */
  next?: ReactNode;
  /** Under the challenge: where the screen came from, and how to get another. */
  children?: ReactNode;
}) {
  const { scenario, done, client } = props;
  const [run, setRun] = useState(0);
  const [verdict, setVerdict] = useState<AnswerResult | null>(null);

  // New tools per program and per try: the clock for "too fast" starts when the screen is whole.
  const tools: ToolProvider = useMemo(() => {
    if (!done) return {};
    const base = client.toolProvider(scenario);
    return {
      ...base,
      answer: async (args: Record<string, unknown>) => {
        const r = (await base.answer!(args)) as AnswerResult;
        if (r.result !== "retry") setTimeout(() => setVerdict(r), r.result === "pass" ? 700 : 0);
        return r;
      },
    };
  }, [client, scenario, done, run]);
  const frame = useMemo(
    () => ({ attemptsLeft: 3, onStop: () => void tools.answer?.({ stop: true }), closed: verdict !== null }),
    [tools, verdict],
  );
  const again = () => {
    setVerdict(null);
    setRun((n) => n + 1);
  };

  return (
    <div className="challenge-layout">
      <CommandPanel view={{ command: scenario.command, cwd: scenario.facts.cwd, facts: scenario.facts }} />
      <div className="challenge-col">
        {verdict ? (
          <Verdict result={verdict} onAgain={again} next={props.next} />
        ) : (
          <Stage
            id={`${scenario.slug}-${scenario.recordedAt}-${run}`}
            facts={scenario.facts}
            program={scenario.screen.program}
            done={done}
            tools={tools}
            frame={frame}
            brokenHint="This program did not render. Stop, or load the recorded screen again."
          />
        )}
        {props.children}
      </div>
    </div>
  );
}
