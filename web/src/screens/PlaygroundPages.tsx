// A recorded scenario (with "write a new screen" through the model) and the live package check.
import { ArrowRight, Package, Sparkle } from "lucide-react";
import { useEffect, useState } from "react";
import { type PlaygroundClient, type PlaygroundEvent, RouteError, type Scenario, type ScenarioCard } from "../live/index.ts";
import { Checkbox } from "../styles/tick.tsx";
import { Play } from "./Play.tsx";

const SPENT = "Today's allowance is spent. The recorded screens still work; come back tomorrow.";
const why = (err: unknown) =>
  err instanceof RouteError && err.code === "allowance-spent"
    ? SPENT
    : `The server did not answer (${err instanceof Error ? err.message : "error"}).`;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function ScenarioPage(props: { slug: string; client: PlaygroundClient; next?: ScenarioCard }) {
  const { slug, client, next } = props;
  const [recorded, setRecorded] = useState<Scenario | null | "missing">(null);
  const [fresh, setFresh] = useState<{ scenario: Scenario; done: boolean } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    client.load(slug).then(setRecorded, () => setRecorded("missing"));
  }, [client, slug]);

  if (recorded === "missing") return <p className="inline-error">There is no scenario called {slug}.</p>;
  if (!recorded) return <p className="loading">Loading the scenario…</p>;

  const regenerate = async () => {
    setError("");
    const base: Scenario = { ...recorded, recordedAt: new Date().toISOString(), screen: { ...recorded.screen, program: "" } };
    setFresh({ scenario: base, done: false });
    try {
      let text = "";
      const done = await client.regenerate(slug, (delta) => {
        text += delta;
        setFresh({ scenario: { ...base, screen: { ...base.screen, program: text } }, done: false });
      });
      const model = done.source === "default" ? "default" : recorded.model;
      setFresh({ scenario: { ...base, model, screen: { program: done.program, choice: done.choice, consequence: done.consequence } }, done: true });
    } catch (err) {
      setFresh(null);
      setError(why(err));
    }
  };

  const shown = fresh ?? { scenario: recorded, done: true };
  const source = !fresh
    ? recorded.model === "default"
      ? `Recorded default screen, written by code without a model, on ${day(recorded.recordedAt)}`
      : `Recorded screen, written by ${recorded.model} on ${day(recorded.recordedAt)}`
    : !fresh.done
      ? `The model is writing a new screen for the same facts…`
      : shown.scenario.model === "default"
        ? "The model did not pass lint, so code wrote the default screen"
        : `A new screen, written just now by ${shown.scenario.model}`;

  return (
    <>
      <h1 className="page-title">{recorded.title}</h1>
      <Play
        scenario={shown.scenario}
        done={shown.done}
        client={client}
        next={
          next && next.slug !== slug ? (
            <a className="btn btn-primary" href={`#/s/${next.slug}`}>
              Next scenario <ArrowRight aria-hidden="true" />
            </a>
          ) : undefined
        }
      >
        <div className="source">
          <p>{source}</p>
          <button type="button" className="btn" onClick={regenerate} disabled={fresh?.done === false}>
            <Sparkle aria-hidden="true" />
            Write a new screen
          </button>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </Play>
    </>
  );
}

/** `clean`: the stream ended after `facts` with nothing at risk, so no challenge comes. */
type Check = { scenario: Scenario | null; program: string; done: boolean; clean?: boolean };

/** `crossenv, cross-env` → up to 3 names. */
const namesOf = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))].slice(0, 3);

export function PackagePage({ client }: { client: PlaygroundClient }) {
  const [text, setText] = useState("crossenv cross-env");
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (names: string[]) => {
    setError("");
    setBusy(true);
    let state: Check = { scenario: null, program: "", done: false };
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
        state = { scenario: { ...state.scenario, model, screen: { program: e.data.program, choice: e.data.choice, consequence: e.data.consequence } }, program: e.data.program, done: true };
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

  const names = namesOf(text);
  const scenario = check?.scenario;
  return (
    <>
      <h1 className="page-title">Check a package before an agent installs it</h1>
      <form
        className="package-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (names.length) void run(names);
        }}
      >
        <label htmlFor="names" className="entry-label">
          Up to three npm names. The server asks the npm registry, and Monid what GitHub knows.
        </label>
        <div className="package-row">
          <input id="names" className="entry-input mono" value={text} onChange={(e) => setText(e.target.value)} autoCapitalize="off" spellCheck={false} />
          <button type="submit" className="btn btn-primary" disabled={busy || names.length === 0}>
            <Package aria-hidden="true" /> Check
          </button>
        </div>
      </form>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {check && !scenario && <p className="loading">Asking npm and Monid about {names.join(", ")}…</p>}
      {check?.clean && (
        <section className="challenge play-verdict" data-status="allowed" aria-labelledby="clean-title">
          <div className="challenge-content">
            <div className="state-mark">
              <Checkbox checked={false} size={44} />
            </div>
            <h2 id="clean-title" className="challenge-title">
              Nothing flagged.
            </h2>
            <p className="challenge-detail">
              <code>{check.scenario?.command}</code> would run unchallenged: no captcha, no delay.
            </p>
          </div>
        </section>
      )}
      {scenario && !check.clean && (
        <Play
          scenario={check.done ? scenario : { ...scenario, screen: { ...scenario.screen, program: check.program } }}
          done={check.done}
          client={client}
        />
      )}
    </>
  );
}
