// A recorded report: the meta line, the title, Exhibit A and Fig. 1 (Play), a fresh screen from the
// model on request, and Exhibit B: the program behind Fig. 1 with the placeholders code filled in.
import { ArrowRight, Sparkle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { explain, RouteError, type PlaygroundClient, type Scenario } from "../live/index.ts";
import { pad } from "./Exhibit.tsx";
import { Play } from "./Play.tsx";
import { OtherReports } from "./Reports.tsx";

export const HOME_TITLE = "Prove you’re not a robot who presses Yes.";

const SPENT = "Today's allowance is spent. The recorded screens still work; come back tomorrow.";
export const why = (err: unknown) =>
  err instanceof RouteError && err.code === "allowance-spent"
    ? SPENT
    : `The server did not answer (${err instanceof Error ? err.message : "error"}).`;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });

const HOW_TO: Record<Scenario["screen"]["choice"]["kind"], string> = {
  "select-all": "Pick tiles, then Verify",
  "type-number": "Type the number, then Verify",
  "type-back": "Type it back, then Verify",
};

export function Report(props: {
  scenario: Scenario;
  client: PlaygroundClient;
  /** Place in the index, from 1, and the index's length; absent while the index loads. */
  no?: number;
  of?: number;
  next?: Scenario;
  /** Every report, listed beside a report page's own. */
  reports?: Scenario[];
  /** The home page: its own title, and the report's title moves to the meta line. */
  home?: boolean;
  /** Between the hero and Exhibit B: the home page's index. */
  children?: ReactNode;
}) {
  const { scenario: recorded, client, next } = props;
  const [fresh, setFresh] = useState<{ scenario: Scenario; done: boolean } | null>(null);
  const [error, setError] = useState("");

  const regenerate = async () => {
    setError("");
    const base: Scenario = { ...recorded, recordedAt: new Date().toISOString(), screen: { ...recorded.screen, program: "" } };
    setFresh({ scenario: base, done: false });
    try {
      let text = "";
      const done = await client.regenerate(recorded.slug, (delta) => {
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
      ? "The model is writing a new screen for the same facts…"
      : shown.scenario.model === "default"
        ? "The model did not pass lint, so code wrote the default screen"
        : `A new screen, written just now by ${shown.scenario.model}`;
  const unit = recorded.facts.sets.find((s) => s.id === recorded.facts.target)?.unit ?? "things";
  const aged = recorded.facts.facts.some((f) => f.kind === "commit" || (f.kind === "package" && f.createdAt));

  return (
    <>
      <section className="hero" aria-labelledby="page-title">
        <div className="wrap report">
          <p className="meta-line">
            {props.no !== undefined && (
              <span>
                <b>Report {pad(props.no)}</b>
                {props.of ? ` of ${pad(props.of)}` : ""}
              </span>
            )}
            {props.home && <span>{recorded.title}</span>}
            <span className="num">Recorded {when(recorded.recordedAt)} UTC</span>
          </p>
          <div className="head">
            <h1 id="page-title">{props.home ? HOME_TITLE : recorded.title}</h1>
            {props.home ? (
              <p>
                Before Claude Code runs a command it cannot undo, your phone shows a captcha. What it asks comes from a{" "}
                <b>read-only dry run</b>: here, the {unit} at stake in <code>{recorded.command}</code>. Solve the one
                your phone got.
              </p>
            ) : (
              <p>
                Claude Code was about to run <code>{recorded.command}</code>. A <b>read-only dry run</b> read the {unit}{" "}
                at stake, and the phone showed this captcha. Solve it.
              </p>
            )}
          </div>
          <Play
            scenario={shown.scenario}
            done={shown.done}
            client={client}
            asOf={recorded.recordedAt}
            next={
              next && next.slug !== recorded.slug ? (
                <a className="btn btn-ink" href={`#/s/${next.slug}`}>
                  Next report <ArrowRight aria-hidden="true" />
                </a>
              ) : undefined
            }
          >
            <span>{source}.</span> {aged && "Ages are as of the recording. "}
            {HOW_TO[shown.scenario.screen.choice.kind]}; a wrong answer says what is at stake.
            <span className="fig-tools">
              <button type="button" className="btn btn-small" onClick={regenerate} disabled={fresh?.done === false}>
                <Sparkle aria-hidden="true" />
                Write a new screen
              </button>
              <span>The model writes it live, with a daily limit.</span>
            </span>
            {error && (
              <span className="inline-error" role="alert">
                {error}
              </span>
            )}
          </Play>
          {!props.home && props.reports && props.reports.length > 1 && (
            <OtherReports reports={props.reports} current={recorded.slug} />
          )}
        </div>
      </section>
      {props.children}
      {shown.done && <ExhibitB scenario={shown.scenario} />}
    </>
  );
}

const PLACEHOLDER: Record<string, string> = {
  n: "the total of the set",
  who: "first names of the authors in the set",
  what: "the unit of the set",
};

/** The program with placeholders marked and quoted fact and set ids underlined. */
function highlight(program: string, ids: Set<string>) {
  return program.split(/(\{(?:n|who|what):[^}]+\}|"[\w:.-]{1,40}")/).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : part.startsWith("{") ? (
      <span key={i} className="ph">
        {part}
      </span>
    ) : ids.has(part.slice(1, -1)) ? (
      <span key={i} className="id">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function ExhibitB({ scenario }: { scenario: Scenario }) {
  const { facts, screen } = scenario;
  const { placeholders, key, consequence } = explain(scenario);
  const ids = new Set([...facts.facts.map((f) => f.id), ...facts.sets.map((s) => s.id)]);
  const byModel = scenario.model !== "default";
  return (
    <section className="program" aria-labelledby="program-title">
      <div className="wrap program-grid">
        <h2 id="program-title">
          {byModel ? "The model wrote ids. Code filled in the names." : "Code wrote this screen and filled in the names."}
        </h2>
        <div>
          <span className="label">Exhibit B. The OpenUI Lang program behind Fig. 1</span>
          <pre className="program-code">{highlight(screen.program, ids)}</pre>
          <p className="small">
            {byModel
              ? "The model gets fact ids, kinds and set membership. It never sees commit messages, author names, row values or the answer."
              : "Code writes this default screen when the model is off, slow, or its program fails lint. The answer is computed and checked the same way."}
          </p>
        </div>
        <div>
          <table className="fill">
            <thead>
              <tr>
                <th scope="col">Placeholder</th>
                <th scope="col">Filled by code from the dry run</th>
              </tr>
            </thead>
            <tbody>
              {placeholders.map(({ p, value }) => {
                const [, kind = "", set = ""] = /\{(\w+):([^}]+)\}/.exec(p) ?? [];
                return (
                  <tr key={p}>
                    <td>{p}</td>
                    <td>
                      {value}, {PLACEHOLDER[kind]} <code>{set}</code>
                    </td>
                  </tr>
                );
              })}
              {key !== null && (
                <tr>
                  <td>answer key</td>
                  <td>
                    <code>{key}</code>, computed by code, never sent to the model
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {consequence && <p className="filled">“Try again. {consequence}”</p>}
        </div>
      </div>
    </section>
  );
}
