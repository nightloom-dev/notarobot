// One open challenge: what the agent typed, what the dry run found, and the program the model (or
// the default screen) wrote, rendered through OpenUI with our library.
import { Renderer } from "@openuidev/react-lang";
import { Hand, Terminal } from "lucide-react";
import { useMemo, useState } from "react";
import type { ChallengeView, DaemonClient } from "../live/index.ts";
import { Checkbox } from "../styles/tick.tsx";
import { FactsProvider, library, type ChallengeFrame } from "../views/index.ts";

const NOTES: Record<ChallengeView["facts"]["notes"][number], string> = {
  "remote-moved": "The remote moved since your last fetch.",
  "as-of-last-fetch": "As of your last fetch: the remote did not answer.",
  "reflog-recoverable": "Recoverable from the reflog, if you know to look.",
  "scripts-not-run": "Files a build script would add are not listed.",
  "no-dry-run": "No dry run for this command.",
  "sample-only": "A sample: the totals are real counts.",
  "outside-project": "The target is outside the project.",
  partial: "Too many to read in time: there are at least this many.",
};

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
      {facts.notes.length > 0 && (
        <ul className="command-notes">
          {facts.notes.map((n) => (
            <li key={n}>{NOTES[n]}</li>
          ))}
        </ul>
      )}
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

export function ChallengeScreen({ view, client }: { view: ChallengeView; client: DaemonClient }) {
  const [stopError, setStopError] = useState("");
  const [rendered, setRendered] = useState(true);
  const tools = useMemo(() => client.toolProvider(view.id), [client, view.id]);
  const onStop = useMemo(
    () => () => {
      setStopError("");
      client.stop(view.id).catch(() => setStopError("Stop did not reach notarobot. Tap it again."));
    },
    [client, view.id],
  );
  const frame: ChallengeFrame = useMemo(
    () => ({ expiresAt: view.expiresAt, attemptsLeft: view.attemptsLeft, onStop, closed: view.status !== "open" }),
    [view.expiresAt, view.attemptsLeft, view.status, onStop],
  );
  const target = view.facts.sets.find((s) => s.id === view.facts.target);
  const read = target ? `Read ${target.total.toLocaleString("en-US")} ${target.unit} at risk.` : "";

  let body;
  if (!view.screen.text) {
    body = <Placeholder busy title="Writing the screen" detail={`${read} The captcha is on its way.`} onStop={onStop} />;
  } else {
    body = (
      <>
        <FactsProvider facts={view.facts} frame={frame}>
          <Renderer
            key={view.id}
            response={view.screen.text}
            library={library}
            isStreaming={!view.screen.done}
            toolProvider={tools}
            onParseResult={(r) => setRendered(Boolean(r?.root))}
          />
        </FactsProvider>
        {view.screen.done && !rendered && (
          <Placeholder
            busy={false}
            title="This screen did not render"
            detail="The program for this command is broken. Stop the agent, or wait for the timeout."
            onStop={onStop}
          />
        )}
      </>
    );
  }

  return (
    <div className="challenge-layout">
      <CommandPanel view={view} />
      <div className="challenge-col">
        {body}
        {stopError && (
          <p className="inline-error" role="alert">
            {stopError}
          </p>
        )}
      </div>
    </div>
  );
}
