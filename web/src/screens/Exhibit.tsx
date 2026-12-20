// Exhibit A: the terminal clipping of what Claude Code was about to run, the line it got back, and
// what the dry run read. The same on the phone and in the playground.
import type { ReactNode } from "react";
import type { Scenario } from "../live/index.ts";
import { count } from "../views/index.ts";

type Facts = Scenario["facts"];
type Fact = Facts["facts"][number];

/** How each analyzer reads without writing (SPEC §5). Text in backticks is code. */
const HOW: Record<Facts["analyzer"], string> = {
  "git-push": "`git ls-remote` and `git rev-list` against the remote branch",
  "git-reset": "`git diff` and `git status` on the work tree",
  "git-branch": "`git rev-list` against every other ref",
  "git-clean": "the same `git clean` with `-n`",
  sqlite: "the statement ran on a temporary copy, then rolled back",
  rm: "`stat` and `git status` on every file",
  "npm-publish": "`npm pack --dry-run`, no scripts run",
  "npm-install": "the npm registry and, through Monid, GitHub",
  fallback: "none, no dry run exists for this command",
};

/** Backticks to <code>. */
export const md = (text: string) => text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

export const pad = (n: number) => String(n).padStart(2, "0");

export const duration = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

const and = (items: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(items);

/** What sits next to the count at stake: whose commits, which table, the secret file. */
function stakeDetail(items: Fact[]): ReactNode {
  const first = items[0];
  if (first?.kind === "commit") {
    const authors = [...new Set(items.map((f) => (f.kind === "commit" && !f.you ? f.author : "you")))];
    return <> by {and(authors)}</>;
  }
  if (first?.kind === "row") return <> from <code>{first.table}</code></>;
  const secret = items.find((f) => f.kind === "file" && f.secret);
  if (secret?.kind === "file") return <>, including <code>{secret.path}</code>, marked secret</>;
  const names = items.flatMap((f) => (f.kind === "package" || f.kind === "table" ? [f.name] : []));
  return names.length ? <>: {md(names.map((n) => `\`${n}\``).join(", "))}</> : null;
}

export type HookLine = { text: string; tone: "allow" | "deny" };

export function Exhibit(props: { facts: Facts; command: string; model?: string; line?: HookLine }) {
  const { facts, model, line } = props;
  const byId = new Map(facts.facts.map((f) => [f.id, f]));
  const target = facts.sets.find((s) => s.id === facts.target);
  const items = (target?.factIds ?? []).flatMap((id) => byId.get(id) ?? []);
  const where = facts.typeBack ? byId.get(facts.typeBack) : undefined;
  const total = target?.total ?? facts.atRisk;
  const unit = target?.unit ?? "items";
  return (
    <div className="exhibit">
      <span className="label">Exhibit A. What Claude Code was about to run</span>
      <pre className="term">
        <span className="term-dot" aria-hidden="true">
          ●
        </span>{" "}
        Bash({props.command}){"\n"}
        <span className="term-dim">{"  ⎿  I'm Not a Robot is checking this command…"}</span>
        {line && <span className={`term-${line.tone}`}>{`\n  ⎿  ${line.text}`}</span>}
      </pre>
      <dl className="facts">
        <dt>Where</dt>
        <dd>
          <code>{facts.cwd}</code>
          {where?.kind === "text" && where.label !== "target" && (
            <>
              , {where.label} <code>{where.value}</code>
            </>
          )}
        </dd>
        <dt>Dry run</dt>
        <dd className="num">
          {duration(facts.ms)}, read-only: {md(HOW[facts.analyzer])}
        </dd>
        <dt>At stake</dt>
        <dd>
          <b className="num">
            {count(total)} {total === 1 ? unit.slice(0, -1) : unit}
          </b>
          {stakeDetail(items)}
        </dd>
        {model && (
          <>
            <dt>Screen</dt>
            <dd>
              {model === "default" ? (
                "Written by code, the default screen; the answer is checked by code"
              ) : (
                <>
                  Written by {model === "model" ? "the model" : <code>{model}</code>} in OpenUI Lang; the answer is
                  checked by code
                </>
              )}
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}
