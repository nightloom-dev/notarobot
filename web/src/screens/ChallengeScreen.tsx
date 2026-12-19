// One open challenge: what the agent typed, what the dry run found, and the program the model (or
// the default screen) wrote, rendered through OpenUI with our library.
import { Renderer } from "@openuidev/react-lang";
import { Hand, Terminal } from "lucide-react";
import { useMemo, useState } from "react";
import type { ChallengeView, DaemonClient, ToolProvider } from "../live/index.ts";
import { Checkbox } from "../styles/tick.tsx";
import { FactsProvider, library, type ChallengeFrame } from "../views/index.ts";

/** The terminal line the agent typed and what the dry run read, beside or above the challenge. */
export function CommandPanel({ view }: { view: Pick<ChallengeView, "command" | "cwd" | "facts"> }) {
  const { facts } = view;
  const units = new Set(facts.sets.map((s) => s.unit));
  return (
    <aside className="command-panel" aria-label="The command">
      <p className="eyebrow">
        <Terminal aria-hidden="true" /> Claude Code wants to run
      </p>
      <p className="command-cwd mono">{view.cwd}</p>
      <pre className="command-line mono">
        <span aria-hidden="true">$ </span>
        {view.command}
      </pre>
      <ul className="command-sets" aria-label="What the dry run read">
        {facts.sets.map((s) => (
          <li key={s.id} data-target={s.id === facts.target}>
            <b>{s.total.toLocaleString("en-US")}</b> {s.id}
            {units.size > 1 && ` ${s.unit}`}
          </li>
        ))}
        {units.size === 1 && <li className="command-unit">{[...units][0]}</li>}
      </ul>
      <p className="command-foot mono">
        dry run · {facts.analyzer} · {Math.round(facts.ms)} ms
      </p>
    </aside>
  );
}

/** Before the first line of the program arrives, and when it cannot render: Stop still works. */
function Placeholder(props: { title: string; detail: string; onStop: () => void; busy: boolean }) {
  return (
    <section className="challenge" aria-busy={props.busy} aria-labelledby="challenge-title">
      <header className="challenge-head">
        <Checkbox checked={false} size={26} />
        <span className="challenge-robot">I'm not a robot</span>
      </header>
      <div className="challenge-content">
        <h1 id="challenge-title" className="challenge-title">
          {props.title}
        </h1>
        <p className="challenge-detail">{props.detail}</p>
        {props.busy && <div className="skeleton-grid" aria-hidden="true" />}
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
}) {
  const [rendered, setRendered] = useState(true);
  const target = props.facts.sets.find((s) => s.id === props.facts.target);
  const read = target ? `Read ${target.total.toLocaleString("en-US")} ${target.unit} at risk.` : "";
  if (!props.program) {
    return <Placeholder busy title="Writing the screen" detail={`${read} The captcha is on its way.`} onStop={props.frame.onStop} />;
  }
  return (
    <>
      <FactsProvider facts={props.facts} frame={props.frame}>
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
        <Placeholder busy={false} title="This screen did not render" detail={props.brokenHint} onStop={props.frame.onStop} />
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
    <div className="challenge-layout">
      <CommandPanel view={view} />
      <div className="challenge-col">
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
    </div>
  );
}
