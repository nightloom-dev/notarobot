# server: the playground API

Owner: stream D. Map: `docs/architecture/ARCHITECTURE.md`. Spec: SPEC §4.2, §8, AC-24, INV-13. One entry: `server/src/index.ts` (`handle(Request) → Response`), called by the Vercel function `api/[...route].ts` and by the dev runner `server/dev.ts` (127.0.0.1:8897, `npm run dev -w server`; Vite proxies `/api` there).

## Routes

Every POST must come from the allowed origin (else 403 `forbidden-origin`, checked before anything else): `ALLOWED_ORIGIN` if set, else `https://${VERCEL_PROJECT_PRODUCTION_URL}` (a system variable Vercel sets on every deployment, so the first deploy works with nothing set by hand), else `http://127.0.0.1:5283` (local dev). A preview deployment's own URL is not the production domain: its page's POSTs are refused unless `ALLOWED_ORIGIN` names it. Errors are JSON `{ error: { code, message } }`.

| Route | Body | Answer |
|---|---|---|
| `GET /api/health` | | `{ ok, model, monid, allowance: { screens, packages }, origin }`: what is left today for everyone, and the origin in effect |
| `POST /api/screen` | `{ slug }` of a recorded scenario | Event stream: `facts { facts, plan }`, `delta { text }`…, `done { program, choice, source }`. 400 bad body, 404 unknown slug, 429 `allowance-spent` |
| `POST /api/package-check` | `{ names }`, 1 to 3 npm names | Event stream: `facts`, then `delta`… and `done`, unless nothing is flagged. 400, 429 as above; a failed registry lookup ends the stream with `error { code: "upstream" }` |

Event stream format: `event: <name>\ndata: <json>\n\n`, events as in `PlaygroundEvents` of `packages/api`.

- `delta.text` is the next chunk; the page appends it. `done.program` is the screen to keep: after a model failure or a lint failure the deltas so far are dropped and `done` carries the default screen (`source: "default"`).
- A cache hit replays `facts`, one `delta` with the whole program, then `done`.
- **Nothing flagged** (package check): only `facts`, with `facts.atRisk === 0` and no `done`. The install would run with no challenge; the page says so.

## Screens

`NOTAROBOT_MODEL`: `on` (the default when `ANTHROPIC_API_KEY` is set) streams `claude-sonnet-5-5` through `packages/remote` with a 20 s budget, then `lint`; `off` sends `done` with the default screen at once; `stub` streams the default screen in 48-character chunks (for building the page with no key). The model gets `promptFor(brief(facts), plan)` only: no names, emails, subjects or file contents.

## Package check facts (`server/src/packages.ts`)

`lookupPackages` (registry, weekly downloads, Monid within `MONID_MAX_COST_USD`, 8 s), then Facts shaped like the npm-install analyzer: ids `p1…` in sorted-name order; `flagged` = a security holding version, created in the last 30 days, or install scripts with under 100 weekly downloads (unknown downloads do not flag); `existing` = the other names on npm (decoys); a name not on npm is a fact in no set (context only). One flagged name alone gets a text fact `t1` (label `target`) and is typed back.

## Limits and cache (`server/src/allowance.ts`, AC-24, INV-13)

Kept in Vercel's runtime cache (`getCache` of `@vercel/functions`; in-memory off Vercel), keys by UTC day, 2-day TTL.

| | Screen | Package check |
|---|---|---|
| Per IP a day (every request, cache hits too) | `DAILY_SCREEN_LIMIT_IP` (5) | `DAILY_PACKAGE_LIMIT_IP` (5) |
| Everyone a day (cache misses only) | `DAILY_SCREEN_LIMIT_ALL` (200) | `DAILY_PACKAGE_LIMIT_ALL` (60: 3 names at most $0.0027 of Monid each stays near $0.50) |
| Cache key, per day | the slug | the sorted name list |

The 6th request from one IP in a day gets 429 `allowance-spent`. The IP is Vercel's `x-real-ip`; the dev runner has none, so local callers share one allowance. A model screen is cached for the day; a default screen after a model failure is not, so the next visitor gets another try (with the model off, the default screen is cached). Counting reads then writes, so a race can let one extra request through.

## Scenarios (`scripts/record-scenarios.ts`)

Builds the demo in a temp dir (`demo/make-demo.ts`), classifies and analyzes the five commands for real, writes `web/public/scenarios/<slug>.json` (`Scenario`), `web/public/scenarios/index.json` (cards: `slug`, `title`, `command`) and `server/src/scenarios.ts` (facts by slug, for `/api/screen`). Temp paths become `/demo/…`.

| Slug | Command |
|---|---|
| `force-push` | `git push --force origin main` |
| `delete-rows` | `sqlite3 data/shop.db "DELETE FROM customers"` |
| `publish-env` | `npm publish` (in `packages/receipt-kit`) |
| `rm-legacy` | `rm -rf src/legacy` |
| `install-removed` | `npm install crossenv` |

- Offline (default): `node scripts/record-scenarios.ts`. Default screens, npm facts from the registry only, no paid call. An analyzer that is not written yet records as fallback (type-back) and the script says so; record again when B's analyzers land.
- Paid, the owner's step: `NOTAROBOT_MODEL=on node --env-file=.env scripts/record-scenarios.ts`. One model call per scenario (prints first-chunk and whole times for U11) and Monid for `npm install` within `MONID_MAX_COST_USD`. A screen that fails lint keeps the default screen and the script prints the errors.

Tests: `server/src/index.test.ts` (router), `server/src/routes.test.ts` (routes, AC-24), `scripts/record-scenarios.test.ts` (offline run on a fresh demo).
