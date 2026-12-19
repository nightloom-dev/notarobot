# remote: model, Monid, npm registry

Owner: stream D. Outbound `fetch` only: no file system, no processes. Keys from the environment.

## Entry `packages/remote/src/index.ts`

| Export | What |
|---|---|
| `streamScreen({ system, user }, onDelta, signal)` → program text | `@anthropic-ai/sdk` 1.23, `client.beta.messages.stream`: `claude-sonnet-5-5` (`SCREEN_MODEL`), `max_tokens` 900, `thinking: { type: "between_tools" }` (Sonnet 5.5's thinking-off; `disabled` is a 400 on it), `output_config.effort: "low"`, system prompt as one cached block, server-side fallback (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`). `maxRetries: 0`. Rejects on an API error, abort, or any `stop_reason` other than `end_turn`. The caller owns the 12 s budget (pass `AbortSignal.timeout(12_000)`) and `NOTAROBOT_MODEL` |
| `runMonid(call, signal?)` → `{ output, costUsd }` | `POST https://api.monid.ai/v1/run` with `{ provider, endpoint, input, maxCost }`, `Authorization: Bearer $MONID_API_KEY`. Cost from `cost.value` (USD), else the deprecated `billing.reportedCost`. Throws on no key, a non-2xx answer (`MAX_COST_EXCEEDED` is a 400), a status other than `COMPLETED`, or a provider status ≥ 400 |
| `lookupPackages(names, { maxCostUsd, signal })` → `PackageFact[]` | Per name, in parallel: registry packument and last-week downloads; then Monid. Id `npm:<name>`. Rejects only when the registry fails or the signal aborts before it answers |
| `MONID_PRICE`, `githubRepo(repository)` | Listed prices; `owner/repo` from any npm repository form |

## Package facts

| Field | Source |
|---|---|
| `exists` | Registry 404 → false; nothing else is fetched and no Monid call is made |
| `createdAt`, `latest` | `time.created`, `dist-tags.latest` of `GET registry.npmjs.org/<name>` (scoped names as `@scope%2fname`) |
| `holding` | `latest` ends in `-security` (`crossenv` → `0.0.2-security`, checked 19.12: U6 holds) |
| `installScripts` | `preinstall`, `install` or `postinstall` in the latest version's manifest |
| `weeklyDownloads` | `GET api.npmjs.org/downloads/point/last-week/<name>` → `downloads` (404 for an unknown name: U4 answered) |
| `repo.url` | The manifest's (else the packument's) `repository`, any npm form, GitHub only |
| `flaggedIssues` | Monid `anyapi /github.search_issues`, body `{ query: "\"<name>\" malicious OR typosquat" }` → `output.data.total` |
| `repo.stars`, `createdAt`, `pushedAt` | Monid `litescrape /github/repository`, `queryParams { owner, repo }` → `output.repository` |
| `owner` | Monid `litescrape /github/user`, `queryParams { username }` → `output.user.login`, `followers` |
| `monidUsd` | Sum of the runs' costs |

Spend cap (INV-13): each call's `maxCost` is its listed price ($0.0024, $0.00015, $0.00015), and calls are made in that order only while the sum of their prices fits `maxCostUsd`, so a package never costs more than the cap ($0.0027 at most against the default $0.01). A holding package skips the repository and user calls (its repository is npm's `security-holder`). A failed or aborted Monid call leaves its fields out.

## U5: Monid inputs and outputs

Written from the docs, not from `monid inspect` (it needs the key, which the workers do not have). Fixtures: `packages/remote/src/fixtures/monid.json`, each marked `_docDerived` with its sources.

- Envelope: `RunCompleted` in `https://monid.ai/openapi.json`.
- Litescrape `/github/repository` and `/github/user`: catalog cards say `method: GET`; `litescrape.com/docs/github-repository` and `/docs/github-user` give the parameters (`owner`, `repo`; `username`) and the illustrative responses. So Monid `input.queryParams`.
- AnyAPI `/github.search_issues`: catalog card `method: POST`, output `output.data.issues[]` plus `hasMore`, `total`. The body field name `query` is **not** documented publicly: confirm with `monid inspect anyapi /github.search_issues` (free) before the live run; if it differs, change the one line in `packages.ts`.

Registry fixtures (`fixtures/registry.json`) are real responses of 19.12, trimmed to the fields read.
