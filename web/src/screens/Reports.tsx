// The home page's index of recorded reports, each drawn from its scenario file, and the margin
// column on how a report gets made.
import { explain, MIN_SOLVE_MS, type Scenario } from "../live/index.ts";
import { count, size } from "../views/index.ts";
import { duration, md, pad } from "./Exhibit.tsx";

type Fact = Scenario["facts"]["facts"][number];

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const GIT: Record<string, string> = { clean: "tracked", modified: "modified", untracked: "untracked", ignored: "ignored", none: "outside git" };

/** One fact of the target set in a few words. */
function brief(f: Fact): string {
  switch (f.kind) {
    case "commit":
      return f.subject;
    case "row":
      return Object.values(f.cells)
        .filter((v) => !/@|^\d{4}-\d\d-\d\d/.test(v))
        .slice(0, 2)
        .join(", ");
    case "file":
      return `\`${f.path.split("/").pop()}\` ${GIT[f.git]}, ${size(f.bytes)}${f.secret ? ", marked secret" : ""}`;
    case "package": {
      const parts = [`\`${f.name}\``];
      if (f.latest) parts.push(`version \`${f.latest}\``);
      if (f.holding) parts.push("an npm security holding package");
      if (f.createdAt) parts.push(`created ${new Date(f.createdAt).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}`);
      if (f.weeklyDownloads !== undefined) parts.push(`${count(f.weeklyDownloads)} downloads a week`);
      return parts.join(", ");
    }
    case "table":
      return `\`${f.name}\`, ${count(f.rows)} rows`;
    case "text":
      return `\`${f.value}\``;
  }
}

/** A sample of what is at stake: three facts of the target set, and how many more. */
function sample({ facts }: Scenario): string {
  const set = facts.sets.find((s) => s.id === facts.target);
  if (!set) return "";
  const shown = set.factIds.slice(0, 3).flatMap((id) => facts.facts.find((f) => f.id === id) ?? []);
  const rows = shown[0]?.kind === "row" ? `From \`${shown[0].table}\`: ` : "";
  const more = set.total - shown.length;
  return `${rows}${shown.map(brief).join("; ")}${more > 0 ? `; and ${count(more)} more` : ""}.`;
}

function kindLine({ facts, screen }: Scenario): string {
  const { choice } = screen;
  const ask =
    choice.kind === "select-all" ? `Select all, ${choice.tiles.length} tiles.` : choice.kind === "type-number" ? "Type the number." : "Type it back.";
  return `${ask} ${facts.analyzer === "npm-install" ? "Registry check" : "Dry run"} ${duration(facts.ms)}.`;
}

function Row({ r, no }: { r: Scenario; no: number }) {
  const [before, stake, after] = explain(r).parts;
  return (
    <li className="rep">
      <span className="no" aria-hidden="true">
        {pad(no)}
      </span>
      <div>
        <h3>{r.title}</h3>
        <code className="cmd">{r.command}</code>
      </div>
      <div className="conseq-cell">
        <p className="conseq">
          {before}
          {stake && <b>{stake}</b>}
          {after}
        </p>
        <p className="detail">{md(sample(r))}</p>
        <p className="kind">{kindLine(r)}</p>
      </div>
      <a className="btn" href={`#/s/${r.slug}`} aria-label={`Solve report ${pad(no)}: ${r.title}`}>
        Solve
      </a>
    </li>
  );
}

function HowItsMade() {
  return (
    <aside className="margin" aria-labelledby="how-title">
      <h2 id="how-title">How a report gets made</h2>
      <ol>
        <li>
          <b>A hook sees every Bash command.</b> Ordinary ones pass in silence: no prompt, no delay.
        </li>
        <li>
          <b>A read-only dry run</b> collects what a risky one would destroy: commits, rows, files, packages.
        </li>
        <li>
          <b>A model writes the captcha</b> in OpenUI Lang. Code binds every tile and number to a fact and checks your
          answer.
        </li>
        <li>
          <b>Your phone buzzes.</b> Answer right and the command runs. Stop, or miss three times, and Claude Code gets
          the reason.
        </li>
      </ol>
      <p className="aside">
        An answer under {MIN_SOLVE_MS / 1000} s counts as wrong. Nobody reads nine tiles in a second.
      </p>
      <h2 className="also">Also checked, not recorded here</h2>
      <ul className="also-list">
        <li>{md("`git reset --hard`, `git branch -D`, `git clean -fdx`: dry run, then tiles")}</li>
        <li>{md("`terraform destroy`, `kubectl delete`, `git filter-branch`, `mkfs`: no dry run, so you type the target back")}</li>
        <li>{md("`npm test`, `git status`, `ls`: never stop")}</li>
      </ul>
    </aside>
  );
}

export function ReportsIndex({ reports }: { reports: Scenario[] }) {
  return (
    <section className="reports" aria-labelledby="reports-title">
      <div className="wrap reports-grid">
        <div>
          <div className="sec-head">
            <h2 id="reports-title">{WORDS[reports.length] ?? reports.length} commands an agent nearly ran</h2>
            <p>
              Each one was a real dry run on a demo shop repo with made-up people. Open a report and solve the screen the
              phone showed.
            </p>
          </div>
          <ol className="index">
            {reports.map((r, i) => (
              <Row key={r.slug} r={r} no={i + 1} />
            ))}
          </ol>
        </div>
        <HowItsMade />
      </div>
    </section>
  );
}

/** Beside a report: every report, the open one marked. */
export function OtherReports({ reports, current }: { reports: Scenario[]; current: string }) {
  return (
    <nav className="more" aria-labelledby="more-title">
      <span className="label" id="more-title">
        All reports
      </span>
      <ol className="more-list">
        {reports.map((r, i) => (
          <li key={r.slug}>
            <a href={`#/s/${r.slug}`} aria-current={r.slug === current ? "page" : undefined}>
              <span className="no" aria-hidden="true">
                {pad(i + 1)}
              </span>
              <span className="more-title">{r.title}</span>
              <code>{r.command}</code>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
