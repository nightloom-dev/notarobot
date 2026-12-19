# I'm Not a Robot: architecture map

Read this before opening code. Every file lives where this map says; a new file with no place here changes the map first, in the same PR. Spec: `docs/spec/SPEC.md`. Streams: `docs/TASKS.md`.
Owners: **A** core, **B** analyzers and demo, **C** local runtime and infra, **D** model, screen library, remote adapters, playground server, **E** interface.

## Repo

```
packages/
  core/                A  pure: no network, no DOM, no Node built-ins
    src/parse/            shell text → Command[]: quotes, operators, $( ), wrappers, bash -c, cd tracking
    src/classify/         Command → pass | check(analyzer) | tamper | unknown-danger; danger words; tamper rules
    src/challenge/        plan(facts), answerKey, check, fill (consequence placeholders)
    src/brief/            facts → redacted model brief (ids, kinds, sets, structure; no free text)
    src/*.ts              command, facts, challenge: the shared types; index.ts is the only entry
  screen/              D  OpenUI library without React: component names, zod props, tool names, prompt, lint, default screens, log screen
  api/                 D  zod wire contracts: hook ⇄ daemon, phone ⇄ daemon, playground routes, scenario file
  remote/              D  outbound fetch only (no fs, no processes): model stream, Monid run, npm registry, lookupPackages
local/                    the `notarobot` bin; Node runs the .ts files directly
  bin/notarobot.mjs    C  argv → src/cli
  src/cli/             C  hook | guard | start | hook-config
  src/hook/            C  Claude Code hook IO: stdin JSON → classify → daemon → one JSON object or nothing
  src/guard/           C  second hook: Read, Grep, Edit, Write, WebFetch on the config dir, settings, daemon port
  src/daemon/          C  node:http: loopback-only /hook, pairing cookie, SSE hub, /api routes, QR, static web/dist
  src/challenges/      C  queue, timer, attempts, model-or-default screen, verdict, log.jsonl
  src/analyzers/       B  git-push, git-reset, git-branch, git-clean, sqlite, rm, npm-publish, npm-install, fallback → Facts
  src/exec/            B  the only process spawner: allowlisted read-only git, `npm pack --dry-run`, env, timeouts
web/                   E  Vite + React, one app, two builds: live (served by the daemon) and playground (VITE_PLAYGROUND=1)
  src/views/              OpenUI React components for packages/screen; tile cards per fact kind
  src/screens/            pair, waiting, challenge, verdict, log, playground home, scenario, package check
  src/live/               daemon client (SSE, answer, stop, toolProvider); playground client (scenarios, local check)
  src/styles/             tokens, Geist, the hand-drawn tick motif
  public/scenarios/    D  recorded scenarios: facts + plan + model screen
server/                D  playground API: handle(Request) → Response; health, screen, package-check; daily limits; cache
api/[...route].ts      D  Vercel function: calls server handle(), nothing else
demo/                  B  make-demo: temp repo with a bare remote and fake authors, shop.db, npm package with a fake .env
e2e/hook/              C  hook process ⇄ daemon specs      e2e/ui/  E  phone viewport, log, playground, axe
scripts/               C  verify, scan-bundle, demo · D record-scenarios
docs/                     spec/, architecture/, TASKS.md (lead only) · modules/<module>.md (module owner)
```

## Runtime

```
Claude Code ─ PreToolUse JSON on stdin ─► notarobot hook
  core.classify ── pass ─────► exit 0, no output
                ── tamper ───► deny JSON
                ── check ────► POST 127.0.0.1:7787/hook/challenge  (request held open until a verdict)
daemon  challenges.open ─► analyzers.analyze ─► exec (git, npm pack) · node:sqlite copy · fs · remote (registry, Monid) ─► Facts
        atRisk = 0 ─► { verdict: pass }
        core.plan ─► core.brief ─► screen.promptFor ─► remote.streamScreen (claude-sonnet-5-5) ─► screen.lint ─► ScreenChoice
                                                         └ error, 12 s, lint failure ─► screen.defaultScreen
        SSE /api/events ─► phone: challenge, screen-delta…, screen-done
phone   Renderer(response, library, toolProvider{answer}) ─► taps ─► Mutation answer ─► POST /api/challenges/:id/answer
daemon  core.answerKey + core.check ─► retry message | allowed | denied (3 strikes, Stop) | expired ─► log.jsonl
        ─► response to the held hook request ─► notarobot hook prints allow or deny JSON ─► Claude Code
playground (Vercel)  /scenarios/*.json ─► same Renderer and views; core.check in the browser
                     /api/screen {slug} ─► model stream · /api/package-check {names} ─► remote.lookupPackages ─► model stream
```

## Dependency rules

```
web/src/screens ─► views, live, styles          web/src/views ─► packages/screen, packages/core (types), styles
web/src/live ─► packages/api, packages/core (check, fill)
local/src/cli ─► hook, guard, daemon             local/src/hook, guard ─► packages/core, packages/api (never analyzers, remote, daemon)
local/src/daemon ─► challenges, packages/api     local/src/challenges ─► analyzers, packages/{core,screen,remote,api}
local/src/analyzers ─► exec, packages/{core,remote}                local/src/exec ─► Node built-ins only
server ─► packages/{api,screen,remote,core}      packages/remote, packages/api ─► packages/core (types)
packages/screen ─► packages/core, @openuidev/lang-core              packages/core ─► nothing
```

- **Arrows point one way.** The pure core sits in the middle: parsing, classification, plan, answer key and check, brief. Adapters are at the edges: process exec, SQLite, file system, npm registry, Monid, model, hook IO, HTTP. Nothing imports `web/src/screens` except `web/src/main.tsx`. `local/`, `server/` and `web/` meet only through `packages/*`.
- **One entry per module:** `index.ts`. Other modules import only that entry. Each module's API is in `docs/modules/<module>.md`.
- **No `utils/`, `helpers/`, `common/`, `shared/`.** Code two modules need belongs to the module that owns the idea or to a `packages/*` contract. No file over 300 lines.
- **Inside `packages/` and `local/`, imports across packages are relative paths with the `.ts` extension** (Node and the Vercel builder load them directly); only `web/` imports the packages by name.
- **Only `local/src/exec` imports `node:child_process`; only `local/src/analyzers` imports `node:sqlite`; only `packages/remote` and `local/src/hook` call `fetch`** (the hook only to 127.0.0.1).
- **Secrets live in env only:** `ANTHROPIC_API_KEY`, `MONID_API_KEY` (daemon from the repo `.env` via `--env-file-if-exists`; server from Vercel env). No `VITE_*` secrets. Fixtures live in `**/fixtures/` and are imported by tests only.
- **Checked by machine** in `scripts/verify` (CI runs the same script): dependency-cruiser rules for every arrow above, core purity through `packages/tsconfig.json` without DOM and Node types, file size, secret, port and English scans, the `@example.com` scan for demo data.

## Interfaces (written first, merged by Sat 19.12 15:00 UTC)

Outlines, not final code. A change needs the OK of the writer and of every user.

| File | Between | Outline |
|---|---|---|
| `packages/core/src/command.ts` (A) | hook, guard (C) · analyzers (B) | `Command { raw, argv: string[], verb, sub?: string, cwd: string \| null /* effective; null = unknown */, opaque: boolean }` · `AnalyzerName = 'git-push' \| 'git-reset' \| 'git-branch' \| 'git-clean' \| 'sqlite' \| 'rm' \| 'npm-publish' \| 'npm-install' \| 'fallback'` · `Classified = { kind: 'pass' } \| { kind: 'tamper', why: string } \| { kind: 'check', analyzer: AnalyzerName, command: Command, also: string[] } \| { kind: 'unknown-danger', command: Command, target: string, also: string[] }` · `parse(text: string, cwd: string): Command[]` · `classify(text: string, cwd: string, env: { port: number, configDir: string, home: string }): Classified` |
| `packages/core/src/facts.ts` (A) | analyzers (B) → challenges (C), screen (D), views (E) | `Fact` = `{ id, kind: 'commit', sha, author, email, date, subject, you: boolean }` \| `{ id, kind: 'file', path, bytes, git: 'clean' \| 'modified' \| 'untracked' \| 'ignored' \| 'none', secret, dir, rebuildable }` \| `{ id, kind: 'row', table, rowid, cells: Record<string, string> /* ≤ 4 columns, ≤ 40 chars */ }` \| `{ id, kind: 'table', name, rows }` \| `{ id, kind: 'package', name, exists, createdAt?, latest?, holding, weeklyDownloads?, installScripts, repo?: { url, stars?, createdAt?, pushedAt? }, owner?: { login, followers? }, flaggedIssues?, monidUsd }` \| `{ id, kind: 'text', label: 'branch' \| 'table' \| 'path' \| 'target', value }` · `FactSet { id, unit: 'commits' \| 'changes' \| 'files' \| 'rows' \| 'tables' \| 'packages', factIds /* sample ≤ 9 */, total }` · `NoteCode = 'remote-moved' \| 'as-of-last-fetch' \| 'reflog-recoverable' \| 'scripts-not-run' \| 'no-dry-run' \| 'sample-only' \| 'outside-project'` · `Facts { analyzer, command, cwd, facts: Fact[], sets: FactSet[], target: string, decoys: string[], typeBack?: string, notes: NoteCode[], severity: 'high' \| 'critical', atRisk: number /* 0 → pass */, ms }` |
| `packages/core/src/challenge.ts` (A) | challenges (C), screen (D), live (E) | `Kind = 'select-all' \| 'type-number' \| 'type-back'` · `Plan { kinds: Kind[], target, decoys, minTarget, minDecoys, typeBack? }` · `ScreenChoice = { kind: 'select-all', tiles: string[] } \| { kind: 'type-number', set: string } \| { kind: 'type-back', fact: string }` · `AnswerKey = { kind: 'select-all', ids: string[] } \| { kind: 'type-number', value: number } \| { kind: 'type-back', text: string }` · `Answer = { picked: string[] } \| { typed: string } \| { stop: true }` · `Check = { ok: true } \| { ok: false, why: 'too-fast' \| 'missed' \| 'extra' \| 'number' \| 'text', missed: string[], extra: string[] }` · `plan(facts): Plan` · `answerKey(facts, plan, choice): AnswerKey` · `check(key, answer, elapsedMs, minMs): Check` · `fill(template: string, facts): string` · `Brief` · `brief(facts): Brief` |
| `packages/screen/src/index.ts` (D) | challenges (C), server (D), views (E) | `components: { name, description, props: ZodObject }[]` for `Challenge`, `TileGrid`, `WarpedNumber`, `NumberEntry`, `TypeBack`, `FactList`, `Note` (SPEC §7.1) · `TOOLS = { answer: 'answer', log: 'log' }` · `promptFor(brief: Brief, plan: Plan): { system: string, user: string }` · `lint(program: string, facts: Facts, plan: Plan): { ok: true, choice: ScreenChoice } \| { ok: false, errors: string[] }` · `defaultScreen(facts, plan): { program: string, choice: ScreenChoice }` · `LOG_SCREEN: string` |
| `packages/api/src/index.ts` (D) | hook, daemon (C) ⇄ live (E); server (D) ⇄ playground (E) | `HookRequest { sessionId, toolUseId, agentId?, cwd, command, classified: Classified }` → `POST /hook/challenge` (loopback) → `HookVerdict { verdict: 'pass' \| 'allow' \| 'deny', reason, context? }` · `ChallengeView { id, command, cwd, analyzer, createdAt, expiresAt, attemptsLeft, facts: Facts, screen: { text, done, source: 'model' \| 'default' }, status: 'open' \| 'allowed' \| 'denied' \| 'expired' \| 'cancelled' }` · SSE `GET /api/events`: `challenge` ChallengeView, `screen-delta { id, text }`, `screen-done { id, source }`, `resolved { id, status }`, `queue { waiting }` · `POST /api/challenges/:id/answer` Answer → `AnswerResult { result: 'pass' \| 'retry' \| 'denied' \| 'expired', message, attemptsLeft }` · `GET /api/log` → `{ entries: LogEntry[], totals: { challenges, caught, saved: Partial<Record<unit, number>> } }` · `LogEntry { id, at, command, analyzer, kind, source, solveMs, firstTry, verdict, saved: { unit, total } \| null }` · `GET /pair?t=` → cookie + 302 · `Scenario { slug, title, command, facts, plan, screen: { program, choice }, recordedAt, model }` · `POST /api/screen { slug }` and `POST /api/package-check { names /* ≤ 3, npm name pattern */ }` → `text/event-stream` (`facts`, `delta`, `done { choice }`, `error`) · `GET /api/health → { ok, model, monid, allowance }` · errors `{ error: { code: 'allowance-spent' \| 'bad-request' \| 'upstream' \| 'forbidden-origin' \| 'unpaired' \| 'not-found' \| 'method-not-allowed', message } }` |
| `packages/remote/src/index.ts` (D) | challenges, analyzers (B, C) · server (D) | `streamScreen(p: { system, user }, onDelta: (text: string) => void, signal: AbortSignal): Promise<string>` · `runMonid(call: { provider, endpoint, input: { body?, queryParams?, pathParams? }, maxCost }): Promise<{ output: unknown, costUsd: number }>` · `lookupPackages(names: string[], opts: { maxCostUsd: number, signal: AbortSignal }): Promise<Extract<Fact, { kind: 'package' }>[]>` |
| `local/src/analyzers/index.ts` (B) | challenges (C) | `analyze(c: Extract<Classified, { kind: 'check' \| 'unknown-danger' }>, deps: { lookupPackages, now: () => Date, signal: AbortSignal, sessionCwd: string }): Promise<Facts>` (never throws: errors become a `fallback` Facts with `no-dry-run`). `Facts.cwd` = `command.cwd ?? sessionCwd`; when `command.cwd` is null the analyzer also adds the note `outside-project` if the target is not under `sessionCwd` |
| `local/src/exec/index.ts` (B) | analyzers (B) | `git(cwd: string, args: string[], opts?: { timeoutMs }): Promise<{ code, stdout }>` (throws on a subcommand outside the allowlist) · `npmPackDryRun(dir: string): Promise<unknown>` |
| `web/src/views/index.ts` (E) | screens (E) | `library` (`createLibrary` over the `packages/screen` specs with React renderers, root `Challenge`) · `FactsProvider({ facts, children })` |
| `web/src/live/index.ts` (E) | screens (E) | `connectDaemon(): { subscribe(fn: (s: LiveState) => void), toolProvider(id), stop(id) }` · `playground(): { scenarios(), load(slug), toolProvider(scenario), regenerate(slug, onDelta), checkPackages(names, onEvent) }` |

## Stack

- **Language and runtime:** TypeScript 6.0.3, npm workspaces, Node ≥ 22.18 (local Node 24; type stripping by default, `node:sqlite` unflagged).
- **Web:** Vite 8.4, React 19.3, `@openuidev/react-lang` 1.3.1, zod 4.6, `lucide-react` 1.94, `@fontsource-variable/geist` and `geist-mono` 5.3.
- **Local:** Node built-ins (`node:http`, `node:sqlite`, `node:child_process`, `fs.glob`), `qrcode` for the terminal QR and the desktop pairing image (version pinned at M0), packages by relative path.
- **Remote and server:** `@anthropic-ai/sdk` 1.23 with `claude-sonnet-5-5`, `@openuidev/lang-core` 1.3.1 (install scripts blocked in the root `package.json`), `@vercel/functions` 4.0 (`getCache` for limits and cache), Monid REST.
- **Tests:** vitest 5.1, Playwright 1.66 (Chromium; Pixel and iPhone viewports), `@axe-core/playwright` 4.14, dependency-cruiser 18.9.
- **Hosting:** Vercel Hobby for the playground (`web/dist` playground build + `api/[...route].ts`). Ports: daemon 7787, web dev 5283, playground server dev 8897; never 3000.
- **CI (GitHub Actions):** `ci.yml` (`scripts/verify`, then L e2e with `NOTAROBOT_MODEL=stub`), `deploy.yml` (green `main` → `vercel deploy --prod` with the owner's token), both copied from Unsaid.
