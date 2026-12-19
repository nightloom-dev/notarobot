# daemon and challenges: `notarobot start`

Owner: stream C. Code: `local/src/daemon/index.ts` (HTTP), `local/src/challenges/index.ts` (the store). Contracts: `packages/api` (stream D). Map: `docs/architecture/ARCHITECTURE.md`.

## Start

`notarobot start` loads the repo's `.env` if it exists (`process.loadEnvFile`), listens on `NOTAROBOT_HOST:NOTAROBOT_PORT` (default `0.0.0.0:7787`, so the phone on the same Wi-Fi reaches it; `127.0.0.1` keeps it desktop only), and prints a terminal QR of `http://<lan-ip>:<port>/pair?t=<token>` and the desktop link `http://127.0.0.1:<port>/pair?t=<token>`. It stays in the foreground; Ctrl+C stops it.

The token lives in `<config dir>/token` (`~/.config/notarobot`, or `NOTAROBOT_CONFIG_DIR`): 32 random bytes in base64url, file mode 0600 in a 0700 folder, made on the first start and kept, so a paired phone stays paired across restarts. Delete the file to unpair every device.

## Routes

Every request: the `Host` header must be an IP literal or `localhost` (a web page cannot rebind a DNS name to the daemon), else 403 `forbidden-origin`. Every POST with an `Origin` other than `http://<Host>`: 403 `forbidden-origin`. Errors are `ApiError` JSON.

| Route | Who | Answer |
|---|---|---|
| `POST /hook/challenge` | `127.0.0.1` or `::1` only (403 otherwise, `127.0.0.2` included) | `HookRequest` in; held open until the verdict; `HookVerdict` out. 400 for a body that is not a `HookRequest`, 500 `upstream` when analysis or screen building throws (the hook then denies) |
| `GET /pair?t=<token>` | anyone with the link | 302 to `/` with `Set-Cookie: notarobot=<token>; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`; 401 `unpaired` for a wrong token |
| `GET /api/events` | paired cookie (401 `unpaired` without) | SSE, see "Events" below |
| `POST /api/challenges/:id/answer` | paired cookie | `Answer` in, `AnswerResult` out; 404 `not-found` for an unknown id |
| `GET /api/log?limit=` | paired cookie | `LogResponse`: newest first, default 50 entries; totals over the whole log |
| `GET` anything else | anyone | a file from `web/dist`, or `web/dist/index.html` for paths that are not files (client routing); nothing outside `web/dist` |

## Events (`GET /api/events`)

Only the challenge at the front of the queue is sent; the others count in `queue`.

- On connect: `challenge` with the front challenge as it is now (its `screen.text` holds the program so far), then `queue { waiting }`.
- A challenge reaching the front: `challenge` with `screen: { text: "", done: false, source }` (or what is written so far).
- While the screen is written: `screen-delta { id, text }`, where `text` is the next chunk only; the page appends it. The accumulated text is never sent in a delta.
- Screen finished: `screen-done { id, source }`. If the model stream failed (error, 12 s budget, lint), a `challenge` with the whole default program (`done: true, source: "default"`) comes first and replaces what was streamed; the page replaces the challenge by `id`.
- `resolved { id, status }` when a challenge ends, then the next front challenge, then `queue`.

## The screen

`NOTAROBOT_MODEL`: `on` (the default when `ANTHROPIC_API_KEY` is set) streams the model through D's `promptFor(brief(facts), plan)` → `streamScreen` with a 12 s budget (and the hook's abort) → `lint`; any failure gives `defaultScreen`. `off` (the default without a key) gives `defaultScreen` at once. `stub` streams the `defaultScreen` program in 24-character chunks, one SSE event each, with no network (CI and e2e). `DAILY_SCREEN_LIMIT_LOCAL` (200) model screens a day, counted in memory, then default screens. Answers before the screen is done get `retry` "The screen is still loading." without a strike; Stop works at any time. If no screen can be built at all (the default screen or the answer key throws), the challenge ends `denied` with "I'm Not a Robot: could not build a captcha for … (…), so it is blocked."

## The challenge store

`createChallenges({ settings, logFile, logic?, now? })`; `settings` from `settingsFromEnv`; `logic` holds `analyze`, `plan`, `answerKey`, `check`, `fill`, `brief`, `promptFor`, `streamScreen`, `lint`, `defaultScreen` (the real ones from streams A, B, D by default; tests pass stand-ins from `local/src/challenges/fixtures/push.ts`).

- `open(request, signal)`: analyse (B) with the hook input's `cwd` as `sessionCwd` → `atRisk` 0 gives `{ verdict: "pass", reason: "nothing at risk" }` and a `passed` log line (for `npm-install`, the names in the `missing` set go to Claude as `context`: "npm has no package named x; it may be a made-up name.", which the hook prints as `additionalContext` with no decision); else `plan` → the challenge joins a FIFO queue with its own timer (`CHALLENGE_TIMEOUT_S`, 300) → the screen is written → answer key. The solve time counts from when a phone first had the finished screen.
- `answer(id, answer)`: Stop → denied. Else `check(key, answer, elapsedMs, CHALLENGE_MIN_SOLVE_MS)`: right → allowed; wrong → `retry` with "Try again. " + the filled consequence, or "Too fast. Nobody reads 9 commits in a second."; the `CHALLENGE_MAX_ATTEMPTS`th (3) wrong answer → denied. Answers to a finished challenge return its result again (`expired` with "The agent gave up." after a cancel).
- The hook's request closing before the verdict (Esc in Claude Code kills the hook) → `cancelled`.
- Each challenge ends once (INV-10): the verdict goes to the held hook request, `resolved` to the phones, one line to `log.jsonl` (`<config dir>/log.jsonl`, mode 0600), and the next challenge comes to the front.

| End | Hook verdict | Reason (example) |
|---|---|---|
| allowed | `allow` | "Solved captcha. This would delete Maria's 3 commits." + `context` "The human confirmed after a captcha. …" |
| Stop | `deny` | "I'm Not a Robot: the human stopped \`git push --force origin main\`. This would delete Maria's 3 commits. Do not retry it; ask the human what to do." |
| 3 wrong | `deny` | "I'm Not a Robot: the human answered the captcha wrong 3 times for \`…\`. …" |
| expired | `deny` | "I'm Not a Robot: no answer in 5 minutes for \`…\`. …" |
| cancelled | `deny` (nobody reads it) | "I'm Not a Robot: the agent gave up on \`…\`. …" |

Log totals: `challenges` = entries that were not `passed`; `caught` = challenges with a wrong answer that still ended allowed or denied; `saved` = the target set's total per unit, summed over `denied` and `expired` entries.

## Environment

`NOTAROBOT_PORT`, `NOTAROBOT_HOST`, `NOTAROBOT_CONFIG_DIR`, `NOTAROBOT_MODEL`, `ANTHROPIC_API_KEY` (read by D's `streamScreen`), `DAILY_SCREEN_LIMIT_LOCAL`, `CHALLENGE_TIMEOUT_S`, `CHALLENGE_MAX_ATTEMPTS`, `CHALLENGE_MIN_SOLVE_MS`.
