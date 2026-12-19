# I'm Not a Robot: streams, milestones, cuts

All times UTC. Now: Sat 19.12 13:10. Workers start by 14:15. Spec: `docs/spec/SPEC.md`. Map: `docs/architecture/ARCHITECTURE.md`.

## Milestones

| Milestone | Deadline | Gate (passes when this demo runs as written) |
|---|---|---|
| **I-1 interfaces** | Sat 19.12 15:00 | The interface files of ARCHITECTURE.md are merged to `main`; every stream codes against them and against fixtures, never against a guess |
| **M0 skeleton + hook round trip** | Sat 19.12 18:00 | `scripts/verify` green locally and in CI on GitHub. `echo <documented PreToolUse JSON> \| notarobot hook` prints nothing for `ls`, prints the exact deny JSON for `git push --force origin main` when a fake daemon answers deny, and prints the fail-closed deny with the daemon stopped. Real Claude Code in the demo repo shows our deny reason (AC-22, first half). U1, U2, U3, U5, U7, U10 answered in `docs/modules/*.md` |
| **M1 force push on the phone** | Sat 19.12 23:00 | On the owner's phone, paired by QR: Claude Code in the demo repo asks to `git push --force origin main`; the phone buzzes and shows the tile captcha built from the real analyzer facts (default screen allowed; model screen if ready); a wrong answer names Maria and the count; Stop returns the deny reason to Claude Code; a correct answer returns allow. AC-06, AC-07, AC-08, AC-16, AC-18, AC-19 green |
| **M2 all analyzers + model screens** | Sun 20.12 10:00 | All 9 analyzers produce facts on the demo (AC-09 to AC-13). Model screens stream for every analyzer and pass lint at least 4 times in 5 (AC-15 measured on 20 runs). Log screen works (AC-21). Guard and tamper (AC-05, AC-20). npm install with live Monid on `crossenv` locally |
| **M3 polish + playground + e2e** | Sun 20.12 18:00 | Playground on Vercel through CI: 5 scenarios offline (AC-23), regenerate and package check live with limits (AC-14, AC-24). AC-26 at three widths. Every AC green at its level. README install steps work from a clean clone |
| **Freeze** | Sun 20.12 20:00 | Only fixes for a broken demo path after this |
| **Video and submission** | Sun 20:00 → Mon 21.12 06:00 | Record (shot list frozen Sun 16:00), edit, form texts, links in README, X post by the owner, submit by 06:00; re-check the playground and repo after submitting. Form closes 07:59 |

Kill rule: if M1 is not passed by **Sun 02:00**, the owner decides between stopping and shipping only `git push --force` with the default screen (cuts 1 to 6 at once).

## Streams

Five streams. A worker edits only the paths of their stream; a change in another stream's path goes through its owner. Branch per stream, PR to `main`, CI green before merge. Commit messages in English.

| Stream | Owns (exact paths) | Size |
|---|---|---|
| **A Core** (pure) | `packages/core/**`, `docs/modules/core.md` | 9 h |
| **B Analyzers + demo** | `local/src/analyzers/**`, `local/src/exec/**`, `demo/**`, `docs/modules/analyzers.md`, `docs/modules/exec.md` | 13 h |
| **C Local runtime + infra** | `local/bin/**`, `local/src/cli/**`, `local/src/hook/**`, `local/src/guard/**`, `local/src/daemon/**`, `local/src/challenges/**`, `e2e/hook/**`, `scripts/verify`, `scripts/scan-bundle.mjs`, `.github/**`, root files (`package.json`, `package-lock.json`, `tsconfig*.json`, `.dependency-cruiser.cjs`, `vitest.config.ts`, `playwright.config.ts`, `vercel.json`, `.gitignore`, `.env.example`, `README.md`, `LICENSE`), every `package.json` and `tsconfig.json` in the workspaces, `docs/modules/{local,daemon,hook}.md` | 13 h |
| **D Model, screen, remote, playground server** | `packages/screen/**`, `packages/api/**`, `packages/remote/**`, `server/**`, `api/**`, `web/public/scenarios/**`, `scripts/record-scenarios.*`, `docs/modules/{screen,api,remote,server}.md` | 12 h |
| **E Interface** | `web/**` except `web/public/scenarios/**`, `e2e/ui/**`, `docs/modules/web.md`, `docs/video.md` (shot list) | 14 h |

`docs/spec/**`, `docs/architecture/**` and this file: the lead only.

Interface files (I-1) and their writers: A `packages/core/src/{command,facts,challenge}.ts`; D `packages/{screen,api,remote}/src/index.ts`; B `local/src/{analyzers,exec}/index.ts`; E `web/src/{views,live}/index.ts`.

### A Core

1. I-1: the three type files with doc comments; `index.ts` re-exports them.
2. M0: `parse` and `classify` with a table test of at least 150 commands (AC-01, AC-02): quotes, `&&`, `;`, `|`, `$( )`, backticks, env prefixes, `env`, `sudo`, `bash -c`, `xargs`, `timeout`, `cd` tracking, `git -C`, heredocs as opaque; tamper rules (port, config dir, bin, settings files); danger-word safety net.
3. M1: `plan`, `answerKey`, `check` (too fast, missed, extra, separators, strikes are counted by C), `fill` with `{n:}`, `{who:}`, `{what:}` (AC-16).
4. M1: `brief` and AC-17 (no subject, row value, name, email or content in the brief).
5. M2: classification rows for every analyzer trigger and the fallback danger list of SPEC §5; parser fuzz test (random quotes and operators never throw).
6. M3: fixes; help B and D with fixtures.

### B Analyzers + demo

1. I-1: `analyze` and `exec` signatures.
2. M0: `exec` with the git allowlist (`rev-parse`, `rev-list`, `log`, `for-each-ref`, `ls-remote`, `cat-file`, `merge-base`, `status`, `diff`, `ls-files`, `check-ignore`, `clean -n`, `symbolic-ref`, `config --get`) and the env of SPEC §5; unit test that `push`, `fetch`, `reset`, `gc`, `update-ref`, `clean -f` throw.
3. M0: `demo/make-demo` builds, in a temp dir: `origin.git` (bare), `shop/` clone where `origin/main` has Maria Lopez's 3 commits the local `main` lacks (fetched), 3 local commits by "you", older shared history with Dev Patel and Maria; `shop/data/shop.db` (customers 1,284, orders); `shop/packages/receipt-kit/` with `.env` holding `DEMO_ONLY_NOT_A_REAL_KEY`; untracked and ignored files for `rm` and `clean`. All emails `@example.com`. Prints the paths.
4. M0: record fixtures for U3 (`npm pack --dry-run --json --ignore-scripts` on the demo package) and answer U7 (`backup()` read-only, temp triggers, WAL).
5. M1: `git-push` complete: `@{push}`, refspecs, `+dst`, `--delete`, lease, `ls-remote` with timeout, unknown remote, fast-forward = `atRisk` 0 (AC-06, AC-07, AC-08).
6. M2: `git-reset`, `git-branch`, `git-clean`, `sqlite`, `rm`, `npm-publish`, `npm-install` (calls D's `lookupPackages`, adds decoys from `package.json`), `fallback` (AC-09 to AC-13); answer U4 and U6 (pick another removed typosquat if `crossenv` is not a holding package).
7. M3: budgets per analyzer (SPEC §8), large-repo and large-file guards, fixes.

### C Local runtime + infra

1. M0 first hour: copy Unsaid's tooling and adapt it (`scripts/verify`, `.dependency-cruiser.cjs` with the arrows of ARCHITECTURE.md, `tsconfig*`, `vitest.config.ts`, `playwright.config.ts`, `ci.yml`, `deploy.yml`, `vercel.json`); every `package.json` with the dependency list below; add verify steps for INV-1 (`child_process` only in `local/src/exec`), INV-8 (no `readFile` in analyzers outside `sqlite/`), INV-12 (`@example.com`), no Cyrillic in tracked files.
2. M0: `notarobot hook` (stdin zod schema, classify, POST to the daemon with the request held open, output schema of SPEC §3), fake daemon for tests, AC-03, AC-04; `bin/notarobot.mjs`; `npm link` path checked (U2, U10).
3. M0 with the owner: settings snippet in the demo repo, real Claude Code shows our deny; checks of U1 (`bypassPermissions`, auto mode, `args` spawn, context without a decision).
4. M1: daemon: token in `~/.config/notarobot/token` (0600), `/pair` cookie, QR and desktop link on start, SSE hub, loopback-only `/hook/challenge`, Origin check, challenge queue with timer, strikes, min solve time, cancel on hook disconnect, default screen from D, answer endpoint with `core.check`; serves `web/dist`. AC-18, AC-19 with E.
5. M2: model path in `challenges` (D's `streamScreen` + `lint`, 12 s budget, fallback), `log.jsonl` and `/api/log` (AC-21), `notarobot guard` and tamper e2e (AC-05, AC-20), `hook-config` prints the settings snippet.
6. M3: README install steps from a clean clone, `.env.example`, deploy workflow on green `main`, fixes.

### D Model, screen, remote, playground server

1. I-1: `packages/api` schemas, `packages/screen` component specs and tool names, `packages/remote` signatures.
2. M0: the canonical program for `git-push` and `defaultScreen` for it; `lint` v0 (parser errors, ids, digits); Monid free `inspect` of the three endpoints recorded as fixtures (U5); `/api/health` deployed through CI once the owner set the Vercel secrets.
3. M1: `promptFor` (library prompt with preamble, rules, the canonical example), `streamScreen` on the real API for `git-push`; full `lint` (AC-15); default screens for all analyzers.
4. M2: `lookupPackages` (registry, weekly downloads, three Monid calls, cost cap, AC-13); server routes `/api/screen` and `/api/package-check` with per-IP and global daily limits and a cache (AC-24); `record-scenarios` writes the 5 scenario files from the demo; U11 measured (switch to Haiku if the first tile takes over 4 s).
5. M3: production AC-14 and AC-23 with E; prompt tuning if lint fails more than 1 in 10; `/api/health` shows allowance.

### E Interface

1. I-1: `views` and `live` entries.
2. M0: app shell, tokens, Geist, the hand-drawn tick motif; `Challenge` and `TileGrid` rendering the canonical program on fixture facts through `Renderer`; check that `Mutation("answer")` and `$picked` reach the `toolProvider` (U8).
3. M1: pair screen, `connectDaemon` (SSE with reconnect on visibility change), challenge screen on the phone, buzz and sound (U9), retry, denied, expired, cancelled, queue states; AC-18, AC-19 with C.
4. M2: `WarpedNumber`, `NumberEntry`, `TypeBack`, `FactList`, `Note`; tile cards for file, row, package (Monid chip with cost); log screen from `LOG_SCREEN` with `Query("log")`; playground build: home, scenario, regenerate, package check.
5. M3: polish, three widths, axe (AC-26), reduced motion, empty and error states; shot list in `docs/video.md` frozen Sun 16:00; record-ready demo path.

## Dependencies (C writes every `package.json` in M0; changes later go through C)

- Root dev: `typescript` 6.0.3, `vitest` 5.1.2, `@playwright/test` 1.66.1, `@axe-core/playwright` 4.14.1, `@types/node` 24.19.5, `dependency-cruiser` 18.9.1; `allowScripts` blocks `@openuidev/lang-core`; `engines.node` `>=22.18`.
- `packages/core`: `zod` 4.6.7. `packages/api`: `zod`. `packages/screen`: `@openuidev/lang-core` 1.3.1, `zod`. `packages/remote`: `@anthropic-ai/sdk` 1.23.0.
- `local`: `qrcode` (pin the current version at M0 and record it in `docs/modules/local.md`); `bin: { "notarobot": "bin/notarobot.mjs" }`.
- `web`: `react` and `react-dom` 19.3.1, `@openuidev/react-lang` 1.3.1, `zod` 4.6.7, `lucide-react` 1.94.0, `@fontsource-variable/geist` and `geist-mono` 5.3.1; dev `vite` 8.4.4, `@vitejs/plugin-react` 6.3.1, `@types/react` 19.3.4, `@types/react-dom` 19.3.0.
- `server`: `@vercel/functions` 4.0.5, `zod`.

## Needed from the owner (by Sat 16:00 unless noted)

1. GitHub repo `nightloom-dev/notarobot` (public or private until submission) and push access for the workers.
2. `ANTHROPIC_API_KEY` and `MONID_API_KEY` in the local `.env` of the repo (workers never print them).
3. Vercel project, secret `VERCEL_TOKEN`, variables `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`; in Vercel env: both keys, `ALLOWED_ORIGIN`, the daily limits (by M2).
4. A phone on the same Wi-Fi as the recording machine for M1 (which phone: Android vibrates, iPhone does not).
5. A Monid spend cap for the playground (proposed: $0.50 a day).

## Cut plan, in order

| # | If… (deadline) | Then | We lose |
|---|---|---|---|
| 1 | U8 fails: `Mutation` or `$picked` unreliable (Sat 23:00) | `Challenge` submits through the live client directly; the program keeps the same components without the mutation line | OpenUI tool wiring; the screen is still model-written OpenUI Lang |
| 2 | Monid fixtures or Monid itself fail (Sun 10:00) | `npm-install` uses the registry only; no Monid checkbox on the form | The Monid prize |
| 3 | SQLite copy or triggers unreliable (Sun 10:00) | `sqlite` goes to the fallback type-back | Video scene 5 |
| 4 | Model screens fail lint more than 1 in 5 (Sun 12:00) | The model writes only the title, the consequence and the kind; code picks the tiles; still an OpenUI program | Most of "the model picks the screen" |
| 5 | Phone SSE or buzz flaky (Sun 14:00) | Video uses the desktop browser beside the terminal; the phone appears in one shot | The desk-phone moment |
| 6 | Playground routes not stable (Sun 16:00) | Recorded scenarios only | The live Monid link |
| 7 | Production unstable (Sun 18:00) | Video and local run only | The live-link bonus |
