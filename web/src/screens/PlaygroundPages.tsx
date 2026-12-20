// A recorded report on its own page, and the live package check.
import { Package } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { type PlaygroundClient, type PlaygroundEvent, RouteError, type Scenario } from "../live/index.ts";
import { Checkbox } from "../styles/tick.tsx";
import { Exhibit } from "./Exhibit.tsx";
import { Play } from "./Play.tsx";
import { ExhibitB, Report, why } from "./Report.tsx";

/** A page with only a title and a line: loading, or a report that does not exist. */
function Notice(props: { title: string; children: ReactNode }) {
  return (
    <section className="hero" aria-labelledby="page-title">
      <div className="wrap notice">
        <h1 id="page-title">{props.title}</h1>
        {props.children}
      </div>
    </section>
  );
}

export function ScenarioPage(props: { slug: string; client: PlaygroundClient; reports: Scenario[] | null | "error" }) {
  const { slug, client } = props;
  const [recorded, setRecorded] = useState<Scenario | null | "missing">(null);

  useEffect(() => {
    client.load(slug).then(setRecorded, () => setRecorded("missing"));
  }, [client, slug]);

  if (recorded === "missing")
    return (
      <Notice title="No such report">
        <p>
          There is no report called <code>{slug}</code>. <a href="#/">See all reports</a>.
        </p>
      </Notice>
    );
  if (!recorded)
    return (
      <Notice title="Report">
        <p className="loading" role="status">
          Loading the report…
        </p>
      </Notice>
    );
  const list = Array.isArray(props.reports) ? props.reports : [];
  const i = list.findIndex((r) => r.slug === slug);
  return (
    <Report
      scenario={recorded}
      client={client}
      no={i >= 0 ? i + 1 : undefined}
      of={i >= 0 ? list.length : undefined}
      next={list.length ? list[(i + 1) % list.length] : undefined}
      reports={list}
    />
  );
}

/** `crossenv, cross-env` → up to 3 names. */
const namesOf = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))].slice(0, 3);

/** The names and the Check button. `describedBy`: the ids of the lede and hint around it. */
export function PackageForm(props: { onSubmit: (names: string[]) => void; busy?: boolean; describedBy: string; initial?: string }) {
  const [text, setText] = useState(props.initial || "crossenv, cross-env");
  const names = namesOf(text);
  return (
    <form
      className="check"
      onSubmit={(e) => {
        e.preventDefault();
        if (names.length) props.onSubmit(names);
      }}
    >
      <input
        className="mono"
        aria-label="Up to three npm names"
        aria-describedby={props.describedBy}
        placeholder="crossenv, left-pad"
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" className="btn btn-ink" disabled={props.busy || names.length === 0}>
        <Package aria-hidden="true" /> Check
      </button>
    </form>
  );
}

/** What the check reads, beside the form until a check runs. */
function Reads() {
  return (
    <div className="exhibit">
      <span className="label">What the server reads for each name</span>
      <dl className="facts">
        <dt>npm registry</dt>
        <dd>
          Whether the name exists, when it was created, its latest version (npm swaps a removed package for a{" "}
          <code>-security</code> version), weekly downloads and install scripts
        </dd>
        <dt>GitHub, via Monid</dt>
        <dd>The repository's stars and age, its owner, and issues that call the package malicious or a typosquat. What Monid charged is on each tile</dd>
        <dt>Flagged when</dt>
        <dd>npm holds it for security, it is under 30 days old, or it runs install scripts with under 100 downloads a week</dd>
        <dt>Then</dt>
        <dd>A model writes the captcha for what was flagged. Nothing flagged, no captcha</dd>
      </dl>
    </div>
  );
}

/** `clean`: the stream ended after `facts` with nothing at risk, so no challenge comes. */
type Check = { scenario: Scenario | null; program: string; done: boolean; clean?: boolean; names: string[] };

export function PackagePage({ client, initial }: { client: PlaygroundClient; initial?: string }) {
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (names: string[]) => {
    setError("");
    setBusy(true);
    let state: Check = { scenario: null, program: "", done: false, names };
    setCheck(state);
    const command = `npm install ${names.join(" ")}`;
    const onEvent = (e: PlaygroundEvent) => {
      if (e.event === "facts") {
        state = {
          ...state,
          scenario: {
            slug: "package-check",
            title: command,
            command,
            facts: e.data.facts,
            plan: e.data.plan,
            screen: { program: "", choice: { kind: "select-all", tiles: [] } },
            recordedAt: new Date().toISOString(),
            model: "model",
          },
        };
      }
      if (e.event === "delta") state = { ...state, program: state.program + e.data.text };
      if (e.event === "done" && state.scenario) {
        const model = e.data.source === "default" ? "default" : "model";
        const screen = { program: e.data.program, choice: e.data.choice, consequence: e.data.consequence };
        state = { ...state, scenario: { ...state.scenario, model, screen }, program: e.data.program, done: true };
      }
      if (e.event === "error") throw new RouteError(e.data.code, e.data.message);
      setCheck(state);
    };
    try {
      await client.checkPackages(names, onEvent);
      if (!state.done && state.scenario?.facts.atRisk !== 0) throw new RouteError("upstream", "the check ended early");
      if (!state.done) setCheck({ ...state, clean: true });
    } catch (err) {
      setCheck(null);
      setError(why(err));
    } finally {
      setBusy(false);
    }
  };

  // From the home page's form: #/package/<names> runs at once.
  useEffect(() => {
    if (initial) void run(namesOf(initial));
  }, []);

  const scenario = check?.scenario;
  return (
    <>
      <section className="hero" aria-labelledby="page-title">
        <div className="wrap report">
          <p className="meta-line">
            <span>
              <b>Live check</b>
            </span>
            <span>registry.npmjs.org and, through Monid, GitHub</span>
          </p>
          <div className="head">
            <h1 id="page-title">Check a package before an agent installs it</h1>
            <p id="pkg-lede">
              Type up to three npm names. The server asks the npm registry and, through Monid, GitHub, then streams a
              captcha with the cost on each tile.
            </p>
            <PackageForm onSubmit={run} busy={busy} describedBy="pkg-lede pkg-hint" initial={initial} />
            <p className="hint" id="pkg-hint">
              Live, with a daily limit. When it is spent, the recorded reports still work.
            </p>
            {error && (
              <p className="inline-error" role="alert">
                {error}
              </p>
            )}
            {check && !scenario && (
              <p className="loading" role="status">
                Asking npm and Monid about {check.names.join(", ")}…
              </p>
            )}
          </div>
          {!scenario && (
            <div className="figure">
              <Reads />
            </div>
          )}
          {scenario && check.clean && (
            <>
              <Exhibit facts={scenario.facts} command={scenario.command} />
              <figure className="figure">
                <section className="challenge play-verdict" aria-labelledby="clean-title">
                  <header className="challenge-head">
                    <Checkbox checked size={26} />
                    <span className="challenge-robot">I'm not a robot</span>
                  </header>
                  <div className="challenge-content">
                    <h2 id="clean-title" className="challenge-title">
                      Nothing flagged.
                    </h2>
                    <p className="challenge-detail">
                      <code>{scenario.command}</code> would run unchallenged: no captcha, no delay.
                    </p>
                  </div>
                </section>
                <figcaption>
                  <i>Fig. 1.</i> No screen: the check found nothing at risk, so the phone would stay quiet.
                </figcaption>
              </figure>
            </>
          )}
          {scenario && !check.clean && (
            <Play
              scenario={check.done ? scenario : { ...scenario, screen: { ...scenario.screen, program: check.program } }}
              done={check.done}
              client={client}
            >
              {!check.done
                ? "The model is writing the screen for these packages, live."
                : scenario.model === "default"
                  ? "The model did not pass lint, so code wrote the default screen."
                  : "Written just now by the model in OpenUI Lang, from what npm and GitHub said."}
            </Play>
          )}
        </div>
      </section>
      {check?.done && scenario && <ExhibitB scenario={scenario} />}
    </>
  );
}
