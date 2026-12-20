// The live app the daemon serves: pairing, waiting, the challenge on screen, verdicts.
import { useEffect, useMemo, useRef, useState } from "react";
import { connectDaemon, currentChallenge, type DaemonClient, type LiveState } from "../live/index.ts";
import { Logo } from "../styles/tick.tsx";
import { arm, buzz, flashTitle } from "./alert.ts";
import { ChallengeScreen } from "./ChallengeScreen.tsx";
import { useRoute } from "./hash.ts";
import { LogPage } from "./LogPage.tsx";
import { Connecting, Offline, Unpaired, Waiting } from "./states.tsx";

function useLive(client: DaemonClient): LiveState {
  const [state, setState] = useState<LiveState | null>(null);
  useEffect(() => client.subscribe(setState), [client]);
  return state ?? { connection: "connecting", paired: true, challenges: [], waiting: 0 };
}

function Status({ s }: { s: LiveState }) {
  const label = !s.paired ? "not paired" : s.connection === "open" ? "paired" : s.connection;
  return (
    <span className="status" data-state={s.paired ? s.connection : "unpaired"}>
      <span className="status-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

export function LiveApp() {
  const [client] = useState(connectDaemon);
  const s = useLive(client);
  const [armed, setArmed] = useState(false);
  const open = currentChallenge(s);
  const route = useRoute();
  const logTools = useMemo(() => client.toolProvider(""), [client]);
  const seen = useRef(new Set<string>());

  useEffect(() => {
    if (!open || seen.current.has(open.id)) return;
    seen.current.add(open.id);
    buzz();
  }, [open]);
  const openId = open?.id;
  useEffect(() => (openId ? flashTitle("Answer the captcha") : undefined), [openId]);

  const last = s.challenges.findLast((c) => c.status !== "open") ?? null;
  let page;
  if (!s.paired) page = <Unpaired />;
  else if (open) page = <ChallengeScreen view={open} client={client} />;
  else if (route === "log" && s.connection !== "offline") page = <LogPage tools={logTools} />;
  else if (s.connection === "offline") page = <Offline />;
  else if (s.connection === "connecting" && s.challenges.length === 0) page = <Connecting />;
  else page = <Waiting last={last} armed={armed} onArm={() => setArmed(arm())} />;

  return (
    <div className="app">
      <header className="mast">
        <div className="wrap">
          <a href="#/" className="brand">
            <Logo />
          </a>
          <span className="mast-right">
            {s.waiting > 0 && s.connection === "open" && (
              <span className="queue" role="status">
                {s.waiting} more waiting
              </span>
            )}
            <Status s={s} />
            {s.paired && !open && (
              <nav aria-label="Pages">
                <a href={route === "log" ? "#/" : "#/log"}>{route === "log" ? "Back" : "Log"}</a>
              </nav>
            )}
          </span>
        </div>
      </header>
      <main>
        {open ? (
          page
        ) : (
          <section className="hero">
            <div className="wrap">{page}</div>
          </section>
        )}
      </main>
    </div>
  );
}
