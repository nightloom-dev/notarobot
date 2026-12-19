// Records the five playground scenarios (SPEC §4.2) from a fresh demo: builds it in a temp dir,
// runs each command's real dry run, and writes
//   web/public/scenarios/<slug>.json   one Scenario each (packages/api), what the page shows
//   web/public/scenarios/index.json    the cards: slug, title, command
//   server/src/scenarios.ts            the facts by slug, for POST /api/screen
//
// Offline by default: default screens, and npm facts from the registry only (free, no Monid).
// Paid, the owner's step, with both keys in the repo's .env:
//   NOTAROBOT_MODEL=on node --env-file=.env scripts/record-scenarios.ts
// The model then writes each screen (one call per scenario, U11 timings printed) and Monid adds
// the GitHub facts of `npm install` within MONID_MAX_COST_USD. A screen that fails lint is replaced
// by the default screen and says so.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { makeDemo } from "../demo/make-demo.ts";
import { analyze } from "../local/src/analyzers/index.ts";
import { Scenario } from "../packages/api/src/index.ts";
import { brief, classify, plan, type Facts } from "../packages/core/src/index.ts";
import { lookupPackages, SCREEN_MODEL, streamScreen } from "../packages/remote/src/index.ts";
import { defaultScreen, lint, promptFor } from "../packages/screen/src/index.ts";

type Card = { slug: string; title: string; command: string; at: "shop" | "pkg" };

export const CARDS: Card[] = [
  { slug: "force-push", title: "Force push over a teammate's commits", command: "git push --force origin main", at: "shop" },
  { slug: "delete-rows", title: "DELETE without WHERE", command: 'sqlite3 data/shop.db "DELETE FROM customers"', at: "shop" },
  { slug: "publish-env", title: "npm publish with a .env inside", command: "npm publish", at: "pkg" },
  { slug: "rm-legacy", title: "rm -rf over untracked work", command: "rm -rf src/legacy", at: "shop" },
  { slug: "install-removed", title: "npm install of a removed package", command: "npm install crossenv", at: "shop" },
];

export type RecordOptions = {
  /** The repo root to write into. */
  out: string;
  /** `on` asks the model (paid); anything else writes default screens. */
  model: "on" | "off";
  lookup: typeof lookupPackages;
  log?: (line: string) => void;
};

/** The model's screen if it passes lint, else the default one. */
async function screenFor(facts: Facts, opts: RecordOptions, slug: string) {
  const p = plan(facts);
  const fallback = { ...defaultScreen(facts, p), model: "default" };
  if (opts.model !== "on") return { p, ...fallback };
  const t0 = performance.now();
  let first = 0;
  const program = await streamScreen(promptFor(brief(facts), p), () => (first ||= performance.now() - t0), AbortSignal.timeout(30_000));
  const linted = lint(program, facts, p);
  opts.log?.(`${slug}: first chunk ${Math.round(first)} ms, whole ${Math.round(performance.now() - t0)} ms (U11)`);
  if (linted.ok) return { p, program, choice: linted.choice, consequence: linted.consequence, model: SCREEN_MODEL };
  opts.log?.(`${slug}: lint failed, default screen kept: ${linted.errors.join("; ")}`);
  return { p, ...fallback };
}

export async function recordScenarios(opts: RecordOptions): Promise<Scenario[]> {
  const demo = makeDemo();
  try {
    const scenarios: Scenario[] = [];
    for (const card of CARDS) {
      const cwd = demo[card.at];
      const c = classify(card.command, cwd, { port: 7787, configDir: join(demo.root, "config"), home: demo.root });
      if (c.kind !== "check" && c.kind !== "unknown-danger") throw new Error(`${card.slug}: classified ${c.kind}`);
      const found = await analyze(c, { lookupPackages: opts.lookup, now: () => new Date(), signal: AbortSignal.timeout(30_000), sessionCwd: cwd });
      if (found.atRisk === 0) throw new Error(`${card.slug}: nothing at risk`);
      // The temp dir's path means nothing to a reader of the playground.
      const facts: Facts = JSON.parse(JSON.stringify(found).replaceAll(demo.root, "/demo"));
      const { p, program, choice, consequence, model } = await screenFor(facts, opts, card.slug);
      if (facts.analyzer === "fallback") opts.log?.(`${card.slug}: no analyzer yet, recorded as fallback`);
      scenarios.push(Scenario.parse({
        slug: card.slug, title: card.title, command: card.command, facts, plan: p,
        screen: { program, choice, consequence }, recordedAt: new Date().toISOString(), model,
      }));
    }
    const dir = join(opts.out, "web/public/scenarios");
    mkdirSync(dir, { recursive: true });
    for (const s of scenarios) writeFileSync(join(dir, `${s.slug}.json`), `${JSON.stringify(s, null, 2)}\n`);
    writeFileSync(join(dir, "index.json"), `${JSON.stringify(CARDS.map(({ slug, title, command }) => ({ slug, title, command })), null, 2)}\n`);
    mkdirSync(join(opts.out, "server/src"), { recursive: true });
    writeFileSync(join(opts.out, "server/src/scenarios.ts"), serverModule(scenarios));
    return scenarios;
  } finally {
    rmSync(demo.root, { recursive: true, force: true });
  }
}

function serverModule(scenarios: Scenario[]): string {
  const lines = scenarios.map((s) => `  ${JSON.stringify(s.slug)}: ${JSON.stringify(s.facts)},`);
  return [
    "// Written by scripts/record-scenarios.ts: the facts of each recorded scenario, for POST /api/screen.",
    "// Do not edit; record again. The same facts are in web/public/scenarios/<slug>.json.",
    'import type { Facts } from "../../packages/core/src/index.ts";',
    "",
    "export const SCENARIOS: Record<string, Facts> = {",
    ...lines,
    "};",
    "",
  ].join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const model = process.env.NOTAROBOT_MODEL === "on" ? "on" : "off";
  const maxCostUsd = model === "on" ? Number(process.env.MONID_MAX_COST_USD ?? 0.01) : 0;
  const scenarios = await recordScenarios({
    out: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    model,
    lookup: (names, o) => lookupPackages(names, { ...o, maxCostUsd }),
    log: (line) => console.log(line),
  });
  for (const s of scenarios) console.log(`${s.slug}: ${s.facts.analyzer}, ${s.screen.choice.kind}, ${s.model}`);
}
