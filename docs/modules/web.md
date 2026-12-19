# web: the phone page and the playground

Owner: stream E. Map: `docs/architecture/ARCHITECTURE.md`. Spec: SPEC §4.2, §7.1, §13.

## Modules

| Path | What it holds |
|---|---|
| `src/main.tsx` | Fonts, CSS, mounts `screens` (no StrictMode: one SSE connection per page) |
| `src/styles/` | `tokens.css` (colours, type, buttons, the tick stroke), `app.css` (shell, states, top bar), `command.css`, `challenge.css`, `tiles.css`, `entries.css`, `playground.css`, `log.css`, `tick.tsx` (`Tick`, `Checkbox`, `Logo`) |
| `src/views/` | `library` (packages/screen specs + React renderers), `FactsProvider({ facts, frame?, children })`, `ChallengeFrame`; `Challenge.tsx` (a form: Enter verifies), `TileGrid.tsx`, `tiles.tsx` (cards per fact kind), `entries.tsx` (`WarpedNumber`, `NumberEntry`, `TypeBack`, `Note`), `FactList.tsx`, `warp.tsx` (distorted SVG text), `LogScreen.tsx`; `LOG_SCREEN` re-exported |
| `src/live/` | `connectDaemon()`, `currentChallenge(state)`; `state.ts` is the pure reducer of SSE events; `playground.ts`: `playground()`, `localTools(scenario)`, `localLog()`, `RouteError` |
| `src/screens/` | `App` (live or playground build), `Live.tsx` (state routing, buzz, `#/log`), `ChallengeScreen.tsx` (`CommandPanel`, `Stage`), `states.tsx` (unpaired, offline, connecting, waiting, verdicts), `alert.ts` (vibrate, sound, title), `LogPage.tsx`, `Playground.tsx` (home, routes), `PlaygroundPages.tsx` (scenario, package check), `Play.tsx` (one playable challenge and its verdict), `hash.ts` |

Interface additions (additive, stream E's own files): `FactsProvider` takes an optional `frame: ChallengeFrame` (`expiresAt`, `attemptsLeft`, `onStop`, `closed`): the clock, strikes and Stop are code, not program. `live` also exports `currentChallenge`, `localLog`, `RouteError` and the wire types screens need (`ChallengeView`, `AnswerResult`, `Scenario`, `PlaygroundEvent`), since screens may not import packages/api. The `library` holds `[...components, ...logComponents]`: one library renders the challenge and the log screen.

## How the page reads the daemon

- `GET /api/events` through `EventSource`. Events are validated with `DaemonEvents` from `packages/api`; a bad event is dropped.
- `challenge` replaces the challenge with the same id, so **the daemon may (and should) replay every open challenge on each new SSE connection**: the page reconnects every time it becomes visible, since a phone that slept can hold a dead stream.
- `screen-delta.text` is **appended** to `screen.text` (a chunk, not the text so far). `screen-done` sets `done` and `source`.
- `resolved` changes only a challenge that is still `open`; an answer result does the same at once (`pass` → `allowed`, `denied`, `expired`), so the page does not wait for the event.
- EventSource does not expose the status of a refused stream. On an error the page sends one plain `GET /api/events`: 401 → "not paired", network error or non-2xx → "offline", else it lets the browser retry. A refused stream is reopened every 4 s while paired.
- Answers: `POST /api/challenges/:id/answer` with `{ picked: string[] }`, `{ typed: string }` or `{ stop: true }`; the reply is parsed as `AnswerResult`; a non-2xx reply throws with the `ApiError` message.

## U8 (M1): OpenUI tool wiring in react-lang 1.3.1 — works

Checked 19.12 in Chromium with the canonical program of SPEC §7.1 (`e2e/ui/fixtures/git-push.json`), our library and the live client, against the fake daemon (`e2e/ui/challenge.spec.ts`, AC-18 test):

- `$picked = []` and `TileGrid(…, $picked)`: the `picked` prop arrives as a reactive binding; `useStateField("picked", props.picked)` reads and writes `$picked` (tiles toggle, `aria-pressed` follows).
- `answer = Mutation("answer", {picked: $picked})` and `Challenge(…, Action([@Run(answer)]), answer)`: Verify calls `useTriggerAction()("Verify", undefined, props.submit)`; the runtime evaluates `{picked: $picked}` at that moment and calls `toolProvider.answer({ picked: ["c1", "c2"] })`. The fake daemon received exactly `{ "picked": ["c1", "c2"] }`.
- The `result` prop is the mutation state `{ status: "idle" | "loading" | "success" | "error", data?, error? }`; on success `data` is the tool's return (`AnswerResult`), and the card shows `data.message`. A thrown tool error gives `status: "error"`.
- The parser takes the program with zero errors and finds one mutation statement, `answer` (`src/views/index.test.ts`, program inline).

Cut 1 of TASKS.md is not needed.

## U9 (M1): buzz and sound

- The waiting screen has "Tap to turn on buzz and sound": that tap unlocks `AudioContext` and gives the page the user activation `navigator.vibrate` needs. A new challenge then calls `navigator.vibrate([180, 90, 180])` (where it exists: Android Chrome; iPhone Safari has none) and plays two short tones; the tab title flashes while the page is hidden.
- Checked in Chromium (vibrate called on a new challenge, AC-18 test). **Not yet checked on the owner's phone over plain HTTP on the LAN** (M, needs the phone and stream C's daemon).

## Motion

Plain CSS, all of it off under `prefers-reduced-motion` (ticks then show drawn). The tick draws like a pen in 480 ms: the short leg fast, a beat at the turn, the long leg easing out (`pathLength` 1, so the keyframes are fractions of the stroke); the logo's does not redraw. A challenge card or state panel settles in (220 ms, 6 px); a tile gives a little under the thumb; the skeleton grid breathes while the screen is written.

## Typed kinds

- `WarpedNumber(set, unit)` draws the set's `total` from the facts (never a model number) as `1,284` in SVG glyphs with per-glyph rotation, skew, size and offset, seeded by the text (stable across renders). `TypeBack(fact, $typed)` draws the text fact's `value` the same way, broken into lines of 14 characters at `/ . - _`. Both put the plain value in `aria-label` and are not selectable.
- `NumberEntry` and `TypeBack` bind `$typed`; the answer goes out as `{ typed }` exactly as typed (`1,284` included: the core strips separators).
- The notes are shown only by the program's `Note` components (stream D's default screen writes one per note code), not again in the command panel.
- `e2e/ui/kinds.spec.ts` renders stream D's real `defaultScreen(facts, plan(facts))` for a DELETE without WHERE (type-number), a force push after the remote moved (type-back with the note, AC-07), npm publish (file tiles with the secret badge) and npm install (package tiles with the Monid cost).

## Playground (VITE_PLAYGROUND=1)

- Hash routes, so the static host needs no rewrites: `#/` home (cards from `/scenarios/index.json`), `#/s/<slug>` (`/scenarios/<slug>.json`), `#/package`, `#/log`.
- Answers are checked in the browser: `localTools(scenario)` builds `answerKey(facts, plan, screen.choice)` and runs core `check` with the daemon's rules (1.5 s minimum, 3 attempts, the same retry, too-fast and denial messages, the consequence filled with core `fill`). A finished challenge keeps its verdict. Each verdict goes to `localStorage["notarobot.log"]` (200 entries at most); `localLog()` answers `Query("log")` with the same totals the daemon computes.
- "Write a new screen" posts `{ slug }` to `/api/screen`; deltas are appended while streaming and `done.program` replaces them. "Check a package" posts `{ names }` (up to 3) to `/api/package-check`: `facts`, then the screen; a stream that ends after `facts` with `atRisk 0` shows "Nothing flagged … would run unchallenged". 429 `allowance-spent` says the allowance is spent; the recorded screens keep working.
- Live build: a `Log` link in the top bar opens the log (`GET /api/log` through the same `LOG_SCREEN`); a new challenge takes the screen.

## Checks

- Unit: `npx vitest run web` (reducer of SSE events; the library parses the canonical program; playground answers and log totals with fake timers).
- UI, against the fake daemon (`e2e/ui/fixtures/fake-daemon.ts`: serves the live `web/dist`, pairs with a cookie, streams pushed events, records answers): `npm run build:ui-checks -w web && npx playwright test -c e2e/ui` (live build in `web/dist`, playground build in `web/dist/playground`). The playground specs use `e2e/ui/fixtures/fake-playground.ts` (the playground build, fixture scenarios or D's recorded ones, the two routes answering with events a test sets); AC-23 runs on D's five recorded scenarios with every `/api` request aborted. Ports 5284 and 5285 (one per worker, `workers: 2`). The `@look` test saves screenshots of every state at 390, 768 and 1440 px to `test-results/` and runs axe on each (no serious or critical violations).
- The root `playwright.config.ts` also picks up `e2e/ui/*.spec.ts` in its `pixel` and `iphone` projects; those specs start their own fake daemon and do not use the root web servers.
