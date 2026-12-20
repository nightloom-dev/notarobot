// LogScreen(title, log): the history the `Query("log")` tool returns (SPEC 4.1 scene 8, AC-21):
// totals first, then one row per challenge with its verdict, kind, solve time and first-try flag.
import type { Kind, Unit } from "@notarobot/core";
import type { ComponentRenderProps } from "@openuidev/react-lang";
import { Ban, Hand, TimerOff } from "lucide-react";
import type { ReactNode } from "react";
import { Checkbox } from "../styles/tick.tsx";

/** The shape of a `LogResponse` (packages/api), which views may not import. */
type Entry = {
  id: string;
  at: string;
  command: string;
  kind: Kind | null;
  solveMs: number | null;
  firstTry: boolean;
  verdict: "allowed" | "denied" | "expired" | "cancelled" | "passed";
};
type Log = { entries: Entry[]; totals: { challenges: number; caught: number; saved: Partial<Record<Unit, number>> } };

const isLog = (v: unknown): v is Log =>
  typeof v === "object" && v !== null && Array.isArray((v as Log).entries) && typeof (v as Log).totals === "object";

const n = (count: number, unit: string) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? unit.replace(/s$/, "") : unit}`;

const KIND: Record<Kind, string> = { "select-all": "tiles", "type-number": "count", "type-back": "type back" };

const VERDICT: Record<Entry["verdict"], { label: string; mark: ReactNode }> = {
  allowed: { label: "Allowed", mark: <Checkbox checked size={22} /> },
  denied: { label: "Stopped", mark: <Hand aria-hidden="true" /> },
  expired: { label: "Expired", mark: <TimerOff aria-hidden="true" /> },
  cancelled: { label: "Agent gave up", mark: <Ban aria-hidden="true" /> },
  passed: { label: "Passed in silence", mark: <Checkbox checked={false} size={22} /> },
};

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function Row({ e }: { e: Entry }) {
  const v = VERDICT[e.verdict];
  const tries = e.verdict === "passed" ? null : e.firstTry ? "first try" : "careless answer caught";
  return (
    <li className="log-row" data-verdict={e.verdict}>
      <span className="log-mark">{v.mark}</span>
      <code className="log-command">{e.command}</code>
      <span className="log-meta">
        <span className="log-verdict">{v.label}</span>
        {e.kind && <span>{KIND[e.kind]}</span>}
        {e.solveMs !== null && <span className="mono">{(e.solveMs / 1000).toFixed(1)} s</span>}
        {tries && <span data-first-try={e.firstTry}>{tries}</span>}
        <time className="mono" dateTime={e.at}>
          {time(e.at)}
        </time>
      </span>
    </li>
  );
}

export function LogScreenView({ props }: ComponentRenderProps<{ title: string; log: unknown }>) {
  const log = isLog(props.log) ? props.log : null;
  const saved = Object.entries(log?.totals.saved ?? {}).filter(([, v]) => v);
  return (
    <section className="log" aria-labelledby="log-title">
      <header className="log-head">
        <Checkbox checked size={28} />
        <h1 id="log-title">{props.title}</h1>
      </header>
      {log && (
        <dl className="log-totals">
          <div>
            <dt>Challenges</dt>
            <dd>{log.totals.challenges.toLocaleString("en-US")}</dd>
          </div>
          <div>
            <dt>Careless answers caught</dt>
            <dd>{log.totals.caught.toLocaleString("en-US")}</dd>
          </div>
          <div className="log-saved">
            <dt>Saved</dt>
            <dd data-empty={saved.length === 0}>{saved.length ? saved.map(([u, c]) => n(c!, u)).join(", ") : "nothing yet"}</dd>
          </div>
        </dl>
      )}
      {!log || log.entries.length === 0 ? (
        <p className="log-empty">Nothing yet. Every challenge you answer shows up here.</p>
      ) : (
        <ol className="log-rows">
          {log.entries.map((e) => (
            <Row key={e.id} e={e} />
          ))}
        </ol>
      )}
    </section>
  );
}
