// The playground build (VITE_PLAYGROUND=1, on Vercel): what the judge opens by link (SPEC §4.2).
// Routes: #/, #/s/<slug>, #/package, #/log.
import { ArrowRight, Database, GitCommitHorizontal, Package, Trash2, Upload } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useRoute } from "./hash.ts";
import { localLog, playground, type ScenarioCard } from "../live/index.ts";
import { Checkbox, Logo } from "../styles/tick.tsx";
import { LogPage } from "./LogPage.tsx";
import { PackagePage, ScenarioPage } from "./PlaygroundPages.tsx";

const client = playground();
const logTools = { log: async (args: Record<string, unknown>) => localLog(typeof args.limit === "number" ? args.limit : undefined) };

const ICONS: Record<string, ReactNode> = {
  git: <GitCommitHorizontal aria-hidden="true" />,
  sqlite3: <Database aria-hidden="true" />,
  rm: <Trash2 aria-hidden="true" />,
  publish: <Upload aria-hidden="true" />,
  npm: <Package aria-hidden="true" />,
};
const iconFor = (command: string) => {
  const [verb, sub] = command.split(/\s+/);
  return (verb === "npm" && sub === "publish" ? ICONS.publish : ICONS[verb ?? ""]) ?? ICONS.npm;
};

function Home({ cards }: { cards: ScenarioCard[] | null | "error" }) {
  return (
    <div className="home">
      <section className="hero">
        <Checkbox checked size={44} className="hero-mark" />
        <h1 className="hero-title">
          Prove you are not a robot <span>who presses Yes.</span>
        </h1>
        <p className="hero-text">
          Before Claude Code runs a command it cannot undo, your phone shows a captcha. Its tiles are the real
          consequences, read from a dry run: the commits a force push erases, the rows a DELETE removes, the
          secret file an upload carries. Solve one.
        </p>
      </section>

      <section aria-labelledby="scenarios-title">
        <h2 id="scenarios-title" className="section-title">
          Five commands an agent should not run on a whim
        </h2>
        {cards === "error" ? (
          <p className="inline-error">The scenarios did not load. Reload the page.</p>
        ) : (
          <ul className="cards">
            {(cards ?? []).map((c) => (
              <li key={c.slug}>
                <a className="card" href={`#/s/${c.slug}`}>
                  <span className="card-icon">{iconFor(c.command)}</span>
                  <span className="card-title">{c.title}</span>
                  <code className="card-command">{c.command}</code>
                  <span className="card-go">
                    Solve it <ArrowRight aria-hidden="true" />
                  </span>
                </a>
              </li>
            ))}
            {cards === null && <li className="card card-loading" aria-hidden="true" />}
          </ul>
        )}
      </section>

      <section className="how" aria-labelledby="how-title">
        <h2 id="how-title" className="section-title">
          How it works, in twenty seconds
        </h2>
        <ol className="steps">
          <li>
            <b>A hook sees every Bash command.</b> Ordinary ones pass in silence: no prompt, no delay.
          </li>
          <li>
            <b>A read-only dry run</b> collects what a risky one would destroy: commits, rows, files, packages.
          </li>
          <li>
            <b>A model writes the captcha</b> in OpenUI Lang. Code binds every tile and number to a fact and checks
            your answer. The model never sees the answer, names or row values.
          </li>
          <li>
            <b>Your phone buzzes.</b> Answer right and the command runs. Stop, or miss three times, and Claude Code
            gets the reason.
          </li>
        </ol>
        <a className="btn" href="#/package">
          <Package aria-hidden="true" /> Check any npm package live
        </a>
      </section>

      <section className="limits" aria-labelledby="limits-title">
        <h2 id="limits-title" className="section-title">
          Honest limits
        </h2>
        <ul>
          <li>It stops a human who approves without reading. It does not stop an agent that wants to cheat.</li>
          <li>The phone talks to your machine over plain HTTP on your Wi-Fi. Use a network you trust.</li>
          <li>These scenarios were recorded on a demo repo with made-up people. Answers are checked in your browser.</li>
        </ul>
      </section>
    </div>
  );
}

export function PlaygroundApp() {
  const route = useRoute();
  const [cards, setCards] = useState<ScenarioCard[] | null | "error">(null);
  useEffect(() => {
    client.scenarios().then(setCards, () => setCards("error"));
  }, []);

  const next = (slug: string) => {
    const list = Array.isArray(cards) ? cards : [];
    const i = list.findIndex((c) => c.slug === slug);
    return list[(i + 1) % Math.max(1, list.length)];
  };

  let page;
  if (route.startsWith("s/")) {
    const slug = decodeURIComponent(route.slice(2));
    page = <ScenarioPage key={slug} slug={slug} client={client} next={next(slug)} />;
  } else if (route.startsWith("package")) page = <PackagePage client={client} />;
  else if (route === "log") page = <LogPage tools={logTools} />;
  else page = <Home cards={cards} />;

  return (
    <div className="app">
      <header className="topbar">
        <a href="#/" className="logo-link">
          <Logo />
        </a>
        <nav className="nav" aria-label="Playground">
          <a href="#/" aria-current={route === "" ? "page" : undefined}>
            Scenarios
          </a>
          <a href="#/package" aria-current={route.startsWith("package") ? "page" : undefined}>
            Package
          </a>
          <a href="#/log" aria-current={route === "log" ? "page" : undefined}>
            Your log
          </a>
        </nav>
      </header>
      <main className="page">{page}</main>
    </div>
  );
}
