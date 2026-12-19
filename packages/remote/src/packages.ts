// npm install facts (SPEC §5, AC-13): the registry and weekly downloads from npm, GitHub facts from
// Monid. Monid spend per package is capped before any call is made (INV-13).
import type { PackageFact } from "../../core/src/index.ts";
import { type MonidCall, runMonid } from "./monid.ts";

const REGISTRY = "https://registry.npmjs.org/";
const DOWNLOADS = "https://api.npmjs.org/downloads/point/last-week/";
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"];

/** Listed per-call prices (SPEC V7). Each is the call's maxCost, so a call never charges more. */
export const MONID_PRICE = { issues: 0.0024, repo: 0.00015, user: 0.00015 };

/** GET JSON; null on 404 (the registry's "no such package"). */
async function getJson(url: string, signal: AbortSignal): Promise<any> {
  const response = await fetch(url, { signal, headers: { accept: "application/json" } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

/** `owner/repo` of a GitHub repository field: a URL, `{ url }`, `github:owner/repo` or `owner/repo`. */
export function githubRepo(repository: unknown): { owner: string; repo: string } | null {
  const url = typeof repository === "string" ? repository : (repository as { url?: unknown } | null)?.url;
  if (typeof url !== "string") return null;
  const match =
    url.match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[#?/].*)?$/) ?? url.match(/^(?:github:)?([\w.-]+)\/([\w.-]+)$/);
  return match ? { owner: match[1]!, repo: match[2]! } : null;
}

type LookupOpts = { maxCostUsd: number; signal: AbortSignal; owner?: boolean };

async function lookupOne(name: string, { maxCostUsd, signal, owner = true }: LookupOpts): Promise<PackageFact> {
  const id = `npm:${name}`;
  const path = name.replace("/", "%2f"); // a scoped name is one path segment
  const [doc, downloads] = await Promise.all([getJson(REGISTRY + path, signal), getJson(DOWNLOADS + name, signal).catch(() => null)]);
  if (!doc) return { id, kind: "package", name, exists: false, holding: false, installScripts: false, monidUsd: 0 };

  const latest: string | undefined = doc["dist-tags"]?.latest;
  const manifest = (latest && doc.versions?.[latest]) || {};
  const holding = /-security$/.test(latest ?? "");
  const github = githubRepo(manifest.repository ?? doc.repository);
  const fact: PackageFact = {
    id,
    kind: "package",
    name,
    exists: true,
    createdAt: doc.time?.created,
    latest,
    holding,
    weeklyDownloads: typeof downloads?.downloads === "number" ? downloads.downloads : undefined,
    installScripts: INSTALL_SCRIPTS.some((s) => typeof manifest.scripts?.[s] === "string"),
    repo: github ? { url: `https://github.com/${github.owner}/${github.repo}` } : undefined,
    monidUsd: 0,
  };

  // The calls worth their price first; a holding package's repository is npm's placeholder, not the package's.
  const calls: [keyof typeof MONID_PRICE, MonidCall][] = [
    ["issues", { provider: "anyapi", endpoint: "/github.search_issues", input: { body: { query: `"${name}" malicious OR typosquat` } }, maxCost: MONID_PRICE.issues }],
  ];
  if (github && !holding) {
    calls.push(["repo", { provider: "litescrape", endpoint: "/github/repository", input: { queryParams: { owner: github.owner, repo: github.repo } }, maxCost: MONID_PRICE.repo }]);
    if (owner) calls.push(["user", { provider: "litescrape", endpoint: "/github/user", input: { queryParams: { username: github.owner } }, maxCost: MONID_PRICE.user }]);
  }
  const affordable: typeof calls = [];
  let left = maxCostUsd;
  for (const entry of calls) {
    if (entry[1].maxCost > left) continue;
    left -= entry[1].maxCost;
    affordable.push(entry);
  }
  const apply: Record<keyof typeof MONID_PRICE, (output: any) => void> = {
    issues: (o) => {
      if (o?.data) fact.flaggedIssues = typeof o.data.total === "number" ? o.data.total : (o.data.issues?.length ?? 0);
    },
    repo: (o) => {
      const r = o?.repository;
      if (r) fact.repo = { url: r.html_url ?? fact.repo!.url, stars: r.stargazers_count, createdAt: r.created_at, pushedAt: r.pushed_at };
    },
    user: (o) => {
      if (o?.user) fact.owner = { login: o.user.login, followers: o.user.followers };
    },
  };
  await Promise.all(
    affordable.map(async ([what, call]) => {
      const result = await runMonid(call, signal).catch(() => null); // no Monid facts, not no package
      if (!result) return;
      fact.monidUsd += result.costUsd;
      apply[what](result.output);
    }),
  );
  fact.monidUsd = Math.round(fact.monidUsd * 1e6) / 1e6;
  return fact;
}

/** Names looked up at once; each takes 2 registry requests and up to 3 Monid calls. */
const PARALLEL = 4;

/**
 * Registry facts (exists, created, latest, holding version, install scripts, weekly downloads) and
 * Monid GitHub facts (repository, owner, issues calling it malicious) per name, in order. Monid spend
 * per package stays at or under `maxCostUsd` (INV-13). A name npm does not know costs no Monid call;
 * `owner: false` skips the owner call (decoys: no screen shows the owner).
 * Rejects when the registry fails or the signal aborts before it answers; a failed or aborted Monid
 * call only leaves its facts out.
 */
export async function lookupPackages(names: string[], opts: LookupOpts): Promise<PackageFact[]> {
  const out: PackageFact[] = [];
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const i = next++;
      out[i] = await lookupOne(names[i]!, opts);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, names.length) }, worker));
  return out;
}
