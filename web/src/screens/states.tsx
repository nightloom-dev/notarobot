// The honest states around a challenge (SPEC §13): not paired, daemon offline, waiting for the
// agent, and the verdict of the last challenge.
import { Ban, BellRing, Hand, PlugZap, QrCode, TimerOff } from "lucide-react";
import type { ReactNode } from "react";
import type { ChallengeView } from "../live/index.ts";
import { Checkbox } from "../styles/tick.tsx";

function Panel(props: { mark: ReactNode; title: ReactNode; children: ReactNode }) {
  return (
    <section className="state" aria-labelledby="state-title">
      <div className="state-mark">{props.mark}</div>
      <h1 id="state-title" className="state-title">
        {props.title}
      </h1>
      {props.children}
    </section>
  );
}

export function Unpaired() {
  return (
    <Panel mark={<QrCode aria-hidden="true" />} title="This browser is not paired">
      <p className="state-text">
        Scan the QR code that <code>notarobot start</code> printed in your terminal, or open the desktop link
        it printed. Pairing keeps a cookie in this browser only.
      </p>
    </Panel>
  );
}

export function Offline() {
  return (
    <Panel mark={<PlugZap aria-hidden="true" />} title="notarobot is not running">
      <p className="state-text">
        Start it with <code>notarobot start</code>. Until it runs, Claude Code is blocked from every command
        it cannot undo. This page reconnects by itself.
      </p>
    </Panel>
  );
}

export function Connecting() {
  return (
    <Panel mark={<Checkbox checked={false} size={44} />} title="Connecting to notarobot">
      <p className="state-text">One moment.</p>
    </Panel>
  );
}

const VERDICT: Record<Exclude<ChallengeView["status"], "open">, { title: string; text: string; mark: ReactNode }> = {
  allowed: {
    title: "You read it. The command runs.",
    text: "Claude Code got your answer and goes on.",
    mark: <Checkbox checked size={44} />,
  },
  denied: {
    title: "Stopped.",
    text: "Claude Code got the reason and will ask you what to do.",
    mark: <Hand aria-hidden="true" />,
  },
  expired: {
    title: "Expired.",
    text: "No answer in time, so the command was blocked.",
    mark: <TimerOff aria-hidden="true" />,
  },
  cancelled: {
    title: "The agent gave up.",
    text: "Claude Code cancelled the command before you answered.",
    mark: <Ban aria-hidden="true" />,
  },
};

export function Waiting(props: { last: ChallengeView | null; armed: boolean; onArm: () => void }) {
  const { last } = props;
  const verdict = last && last.status !== "open" ? VERDICT[last.status] : null;
  return (
    <Panel
      mark={verdict ? verdict.mark : <Checkbox checked={false} size={44} />}
      title={verdict ? verdict.title : "Waiting for the agent"}
    >
      {verdict && last && (
        <div className="verdict" data-status={last.status}>
          <p className="state-text">{verdict.text}</p>
          <pre className="term">
            <span className="term-dot" aria-hidden="true">
              ●
            </span>{" "}
            Bash({last.command})
          </pre>
        </div>
      )}
      <p className="state-text">
        Ordinary commands never stop here. Only what Claude Code cannot undo asks you to read.
      </p>
      {props.armed ? (
        <p className="armed">
          <BellRing aria-hidden="true" /> This phone buzzes when a captcha arrives.
        </p>
      ) : (
        <button type="button" className="btn btn-arm" onClick={props.onArm}>
          <BellRing aria-hidden="true" />
          Tap to turn on buzz and sound
        </button>
      )}
    </Panel>
  );
}
