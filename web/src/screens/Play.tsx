// One playable challenge in the playground: Exhibit A and Fig. 1, the program on its facts, answers
// checked in the browser by the core, Stop and three strikes as on the phone, then the stamp and the
// line Claude Code would get.
import { RotateCcw } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { hookLine, type AnswerResult, type PlaygroundClient, type Scenario, type ToolProvider } from "../live/index.ts";
import { Stage } from "./ChallengeScreen.tsx";
import { Exhibit } from "./Exhibit.tsx";

type How = "allowed" | "stopped" | "strikes";

const VERDICT: Record<How, { title: string; stamp: string; sub: string; text: string }> = {
  allowed: {
    title: "You read it. The command runs.",
    stamp: "Read",
    sub: "Claude Code gets allow",
    text: "Claude Code would get allow, with what you confirmed as context: the last line of Exhibit A.",
  },
  stopped: {
    title: "Stopped.",
    stamp: "Stopped",
    sub: "by a human who read it",
    text: "Claude Code would get deny with the reason in Exhibit A, and ask you what to do instead.",
  },
  strikes: {
    title: "Three wrong answers. Denied.",
    stamp: "Denied",
    sub: "three wrong answers",
    text: "Claude Code would get deny with the reason in Exhibit A, and ask you what to do instead.",
  },
};

export function Play(props: {
  scenario: Scenario;
  /** False while a fresh program streams in. */
  done: boolean;
  client: PlaygroundClient;
  /** Ages on the tiles count from here: the recording's time. */
  asOf?: string;
  /** A link to the next thing to try, shown with the verdict. */
  next?: ReactNode;
  /** The caption under Fig. 1: where the screen came from, and how to get another. */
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
    () => ({ attemptsLeft: 3, onStop: () => void tools.answer?.({ stop: true }), closed: verdict !== null, nested: true }),
    [tools, verdict],
  );
  const again = () => {
    setVerdict(null);
    setRun((n) => n + 1);
  };

  const how: How | null = !verdict ? null : verdict.result === "pass" ? "allowed" : verdict.attemptsLeft === 0 ? "strikes" : "stopped";
  const v = how ? VERDICT[how] : null;

  return (
    <>
      <Exhibit
        facts={scenario.facts}
        command={scenario.command}
        model={scenario.model}
        line={how ? { text: hookLine(scenario, how), tone: how === "allowed" ? "allow" : "deny" } : undefined}
      />
      <figure className="figure">
        <div className="sheet-frame">
          <Stage
            id={`${scenario.slug}-${scenario.recordedAt}-${run}`}
            facts={scenario.facts}
            program={scenario.screen.program}
            done={done}
            tools={tools}
            frame={frame}
            asOf={props.asOf}
            brokenHint="This program did not render. Stop, or load the recorded screen again."
          />
          {v && (
            <div className="stamp" data-tone={how === "allowed" ? "ok" : "stop"} aria-hidden="true">
              {v.stamp}
              <small>{v.sub}</small>
            </div>
          )}
        </div>
        <figcaption>
          {v ? (
            <div className="fig-verdict" data-status={how === "allowed" ? "allowed" : "denied"}>
              <h2 className="fig-verdict-title">{v.title}</h2>
              <p>{v.text}</p>
              <div className="fig-actions">
                <button type="button" className="btn" onClick={again}>
                  <RotateCcw aria-hidden="true" />
                  Try it again
                </button>
                {props.next}
              </div>
            </div>
          ) : (
            <>
              <i>Fig. 1.</i> {props.children}
            </>
          )}
        </figcaption>
      </figure>
    </>
  );
}
