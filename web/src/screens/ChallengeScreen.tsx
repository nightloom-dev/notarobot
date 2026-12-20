// One open challenge: what the agent typed, what the dry run found, and the program the model (or
// the default screen) wrote, rendered through OpenUI with our library.
import { Renderer } from "@openuidev/react-lang";
import { Hand } from "lucide-react";
import { useMemo, useState } from "react";
import type { ChallengeView, DaemonClient, ToolProvider } from "../live/index.ts";
import { Checkbox } from "../styles/tick.tsx";
import { FactsProvider, library, type ChallengeFrame } from "../views/index.ts";
import { Exhibit } from "./Exhibit.tsx";

/** Before the first line of the program arrives, and when it cannot render: Stop still works. */
function Placeholder(props: { title: string; detail: string; onStop: () => void; busy: boolean; nested?: boolean }) {
  const Title = props.nested ? "h2" : "h1";
  return (
    <section className="challenge" aria-busy={props.busy} aria-labelledby="challenge-title">
      <header className="challenge-head">
        <Checkbox checked={false} size={26} />
        <span className="challenge-robot">I'm not a robot</span>
      </header>
      <div className="challenge-content">
        <Title id="challenge-title" className="challenge-title">
          {props.title}
        </Title>
        <p className="challenge-detail">{props.detail}</p>
        {props.busy && (
          <div className="skeleton-grid" aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        )}
      </div>
      <footer className="challenge-actions">
        <button type="button" className="btn btn-stop" onClick={props.onStop}>
          <Hand aria-hidden="true" />
          Stop the agent
        </button>
      </footer>
    </section>
  );
}

/** The challenge itself: a program rendered on its facts, or a placeholder until it arrives. */
export function Stage(props: {
  id: string;
  facts: ChallengeView["facts"];
  program: string;
  done: boolean;
  tools: ToolProvider;
  frame: ChallengeFrame & { onStop: () => void };
  /** What the human should do if the program does not render. */
  brokenHint: string;
  /** Ages on the tiles are counted from this time (a recording); now when absent. */
  asOf?: string;
}) {
  const [rendered, setRendered] = useState(true);
  const target = props.facts.sets.find((s) => s.id === props.facts.target);
  const read = target ? `Read ${target.total.toLocaleString("en-US")} ${target.unit} at risk.` : "";
  const { onStop, nested } = props.frame;
  if (!props.program) {
    return <Placeholder busy nested={nested} title="Writing the screen" detail={`${read} The captcha is on its way.`} onStop={onStop} />;
  }
  return (
    <>
      <FactsProvider facts={props.facts} frame={props.frame} asOf={props.asOf}>
        <Renderer
          key={props.id}
          response={props.program}
          library={library}
          isStreaming={!props.done}
          toolProvider={props.tools}
          onParseResult={(r) => setRendered(Boolean(r?.root))}
        />
      </FactsProvider>
      {props.done && !rendered && (
        <Placeholder busy={false} nested={nested} title="This screen did not render" detail={props.brokenHint} onStop={onStop} />
      )}
    </>
  );
}

export function ChallengeScreen({ view, client }: { view: ChallengeView; client: DaemonClient }) {
  const [stopError, setStopError] = useState("");
  const tools = useMemo(() => client.toolProvider(view.id), [client, view.id]);
  const onStop = useMemo(
    () => () => {
      setStopError("");
      client.stop(view.id).catch(() => setStopError("Stop did not reach notarobot. Tap it again."));
    },
    [client, view.id],
  );
  const frame = useMemo(
    () => ({ expiresAt: view.expiresAt, attemptsLeft: view.attemptsLeft, onStop, closed: view.status !== "open" }),
    [view.expiresAt, view.attemptsLeft, view.status, onStop],
  );

  return (
    <section className="hero">
      <div className="wrap report report-live">
        <p className="meta-line">
          <span>
            <b>Claude Code</b> wants to run <code>{view.command}</code>
          </span>
        </p>
        <div className="figure">
          <Stage
            id={view.id}
            facts={view.facts}
            program={view.screen.text}
            done={view.screen.done}
            tools={tools}
            frame={frame}
            brokenHint="The program for this command is broken. Stop the agent, or wait for the timeout."
          />
          {stopError && (
            <p className="inline-error" role="alert">
              {stopError}
            </p>
          )}
        </div>
        <Exhibit facts={view.facts} command={view.command} model={view.screen.source === "default" ? "default" : "model"} />
      </div>
    </section>
  );
}
