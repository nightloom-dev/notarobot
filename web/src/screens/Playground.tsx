// The playground build (VITE_PLAYGROUND=1, on Vercel): what the judge opens by link (SPEC §4.2).
// Routes: #/, #/s/<slug>, #/package, #/package/<names>, #/log.
import { useEffect, useState } from "react";
import { useRoute } from "./hash.ts";
import { localLog, playground, type Scenario } from "../live/index.ts";
import { Logo } from "../styles/tick.tsx";
import { LogPage } from "./LogPage.tsx";
import { PackageForm, PackagePage, ScenarioPage } from "./PlaygroundPages.tsx";
import { HOME_TITLE, Report } from "./Report.tsx";
import { ReportsIndex } from "./Reports.tsx";

const client = playground();
const logTools = { log: async (args: Record<string, unknown>) => localLog(typeof args.limit === "number" ? args.limit : undefined) };
const SOURCE = "https://github.com/nightloom-dev/notarobot";

type Reports = Scenario[] | null | "error";

/** The live package check and the honest limits, at the foot of the home page. */
function Lower() {
  return (
    <section className="lower">
      <div className="wrap lower-grid">
        <div>
          <h2>Check a package before an agent installs it</h2>
          <p className="lede" id="home-pkg-lede">
            Type up to three npm names. The server asks registry.npmjs.org and, through Monid, GitHub, then streams a
            captcha with the cost on each tile.
          </p>
          <PackageForm
            describedBy="home-pkg-lede home-pkg-hint"
            onSubmit={(names) => (location.hash = `#/package/${encodeURIComponent(names.join(", "))}`)}
          />
          <p className="hint" id="home-pkg-hint">
            Live, with a daily limit. When it is spent, the recorded reports still work.
          </p>
        </div>
        <div>
          <h2>Honest limits</h2>
          <ol className="notes">
            <li>It stops a human who approves without reading. It does not stop an agent that wants to cheat.</li>
            <li>The phone talks to your machine over plain HTTP on your Wi-Fi. Use a network you trust.</li>
            <li>
              A force push is checked against your last fetch and <code>git ls-remote</code>. When the remote has commits
              this machine never saw, the screen says so.
            </li>
            <li>These reports were recorded on a demo repo with made-up people. Answers are checked in your browser.</li>
          </ol>
        </div>
      </div>
    </section>
  );
}

function Home({ reports }: { reports: Reports }) {
  const list = Array.isArray(reports) ? reports : [];
  return (
    <>
      {list[0] ? (
        <Report scenario={list[0]} client={client} no={1} of={list.length} next={list[1]} home>
          <ReportsIndex reports={list} />
        </Report>
      ) : (
        <section className="hero" aria-labelledby="page-title">
          <div className="wrap notice">
            <h1 id="page-title">{HOME_TITLE}</h1>
            {reports === "error" ? (
              <p className="inline-error">The reports did not load. Reload the page.</p>
            ) : (
              <p className="loading" role="status">
                Loading the reports…
              </p>
            )}
          </div>
        </section>
      )}
      <Lower />
    </>
  );
}

export function PlaygroundApp() {
  const route = useRoute();
  const [reports, setReports] = useState<Reports>(null);
  useEffect(() => {
    client
      .scenarios()
      .then((cards) => Promise.all(cards.map((c) => client.load(c.slug))))
      .then(setReports, () => setReports("error"));
  }, []);

  const onPackage = route === "package" || route.startsWith("package/");
  let page;
  if (route.startsWith("s/")) {
    const slug = decodeURIComponent(route.slice(2));
    page = <ScenarioPage key={slug} slug={slug} client={client} reports={reports} />;
  } else if (onPackage) page = <PackagePage key={route} client={client} initial={decodeURIComponent(route.slice(8))} />;
  else if (route === "log")
    page = (
      <section className="hero">
        <div className="wrap">
          <LogPage tools={logTools} />
        </div>
      </section>
    );
  else page = <Home reports={reports} />;

  const current = (on: boolean) => (on ? "page" : undefined);
  return (
    <div className="app">
      <header className="mast">
        <div className="wrap">
          <a href="#/" className="brand">
            <Logo />
          </a>
          <nav aria-label="Playground">
            <a href="#/" aria-current={current(route === "" || route.startsWith("s/"))}>
              Reports
            </a>
            <a href="#/package" aria-label="Check a package" aria-current={current(onPackage)}>
              <span className="long">Check a </span>package
            </a>
            <a href="#/log" aria-label="Your log" aria-current={current(route === "log")}>
              <span className="long">Your </span>log
            </a>
            <a className="opt" href={SOURCE}>
              Source
            </a>
          </nav>
        </div>
      </header>
      <main>{page}</main>
      <footer className="colophon">
        <div className="wrap">
          <span>I'm Not a Robot. A captcha for the human, before a coding agent runs something it cannot undo.</span>
          <span>
            Source: <a href={SOURCE}>nightloom-dev/notarobot</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
