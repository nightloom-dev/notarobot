# I'm Not a Robot: build spec

Status: draft for the owner's OK, 2026-12-19 13:10 UTC. After the OK only a human edits this file.
Contest: Burn The Chat (OpenUI buildathon), track Application ("Slow Burn"), plus Best Use of Monid.
Submission closes **Mon 2026-12-21 07:59 UTC** [V1]. Code freeze **Sun 20.12 20:00 UTC**; video Sunday night; submitted by **Mon 06:00 UTC**.
Code map: `docs/architecture/ARCHITECTURE.md`. Streams and milestones: `docs/TASKS.md`.
Labels: **[Vn]** = checked on 19.12, source in Appendix A. **[Un]** = not checked yet; each has an owner and a milestone in Appendix A.

## 1. Goal, user, judge view

**Goal.** Before a coding agent runs something it cannot undo, the human solves a captcha whose tiles are the real consequences, read from a dry run: "Select all commits you are about to destroy", "Type how many rows this DELETE removes", "Tick the files this upload includes" (one of them is `.env`). Ordinary commands are never interrupted. A captcha that proves you are not a robot who presses Yes without reading. A wrong answer says what is at stake: "Try again. This would delete Maria's 3 commits."

**Pain, with sources.**
- Anthropic, on Claude Code: "in practice users accept 93% of them anyway" (manual permission prompts), and names the result approval fatigue [V4].
- A permission game with more than 40,000 runs and 409,000 approve/deny decisions: players missed 1 in 3 threats; the miss rate was 11.7% for obviously destructive commands and 35.0% for scope violations [V5].
- Honest reading: we target the destructive kind, where the miss rate in that game was lowest, still about one in nine. Our claim is "a prompt you cannot click through without reading", not "humans miss a third of `rm -rf`".

**User.** A developer who runs Claude Code daily, often with broad permissions, on repos and local databases that matter. They keep the phone on the desk.

**What the judge sees (one sentence).** Claude Code types `git push --force`, the phone on the desk buzzes, and instead of a Yes button it streams in a captcha whose tiles are the real commits this push would erase, three of them Maria's; one careless tap and it answers "Try again. This would delete Maria's 3 commits."

**Where OpenUI does real work.**
- Every challenge screen is an OpenUI Lang program written by a model for this command and these facts, rendered by `@openuidev/react-lang` with our component library, streaming onto the phone.
- The model picks the captcha kind, the tiles and their order, the wording, and the context list. Code binds every tile and number to a fact, computes the correct answer, and checks the human's answer.
- The answer goes through an OpenUI `Mutation("answer", …)` tool bound to `$picked` / `$typed` state; the log screen reads history through a `Query("log", …)` tool.

**Where Monid does real work.** The `npm install` analyzer asks Monid what GitHub knows about each requested package: its repository (stars, created, last push), its owner, and GitHub issues that call it malicious. These become the tiles of "Select every package npm removed or that is younger than 30 days". In the live playground a judge types any package name and gets the same check, with the Monid cost on each tile. Monid has no npm or vulnerability tools [V7], so registry facts come from `registry.npmjs.org` directly.

## 2. Decisions this spec fixes

| Topic | Decision | Why |
|---|---|---|
| Stack | TypeScript everywhere, npm workspaces, Node ≥ 22.18 (local runs on Node 24). Vite 8.4 + React 19.3 web app, `@openuidev/react-lang` 1.3.1, zod 4.6, vitest 5.1, Playwright 1.66, dependency-cruiser 18.9, `@anthropic-ai/sdk` 1.23 [V10] | Same as Unsaid. 22.18 because the `notarobot` bin runs `.ts` with Node's default type stripping and uses `node:sqlite` without a flag (22.13+) [V8, U10] |
| Hook transport | A `command` hook (`notarobot hook`), matcher `Bash`. The CLI classifies in-process; only risky commands talk to the daemon | An `http` hook would send every Bash call to the daemon, and a stopped daemon would then block everything. The CLI fails closed only where it matters |
| Second hook | `notarobot guard` on `Read\|Grep\|Edit\|Write\|WebFetch`: denies reading or editing the config dir and Claude Code settings files, and fetching the daemon's port | The agent must not read the pairing token or remove its own captcha with a non-Bash tool. A few lines, so it is in |
| Decisions returned | Pass: exit 0, no output. Challenge solved: `allow`. Stopped, 3 wrong answers, time out, daemon down: `deny` with a reason Claude reads | §3. `allow` replaces Claude Code's own prompt for that call; deny and ask rules in settings still apply [V2] |
| Nothing at risk | If the dry run finds nothing to lose (force push that is a fast-forward, `rm -rf dist` of regenerable ignored files only, DELETE that matches 0 rows), the command passes with no challenge | Every needless captcha feeds the fatigue we fight |
| Where analysis runs | In the daemon (Node), on the user's machine, read-only. The hook CLI only parses and classifies | The hook stays fast; analyzers may take a second or two |
| Analyzers never mutate | Git: an allowlist of read-only subcommands. SQLite: a temporary copy made through a read-only connection. Files: `stat` and `readdir` only. npm: `npm pack --dry-run --json --ignore-scripts` and registry GETs | §5, INV-1 |
| Remote commits for `push --force` | Remote-tracking ref + `git ls-remote` (read-only, no objects, 5 s, prompts disabled). If the remote tip is not known locally, the screen says so and the captcha falls back to type-back | We do not fetch: a fetch writes refs and objects. Honest when unknown |
| What the model sees | A redacted brief: fact ids, kinds, set membership and structural attributes (file basename, extension, git status, size bucket, author slot A1/A2 and "is you", table and column names, public package names and signals). **Never** commit messages, row values, author names or file contents | Privacy (row values stay on the machine) and prompt injection (no attacker text reaches the model). Names and numbers reach the screen through placeholders that code fills |
| Model | `claude-sonnet-5-5`, streamed, `max_tokens` 900, 12 s budget for the whole screen, no retry on the hook path. Lint failure or model error → deterministic default screen | $2 / $10 per MTok [V10]. Latency is [U11]; if the first tile takes over 4 s at M2, the screen step moves to `claude-haiku-5-5` |
| Answer check | Code only: `answerKey(facts, plan, choice)` and `check(key, answer, elapsedMs)` in the pure core. The model never sees or writes the answer | INV-2 |
| Phone | The daemon serves the web app on the LAN. On start it prints a QR of `http://<lan-ip>:7787/pair?t=<token>` and a desktop link. Pairing sets an HttpOnly, SameSite=Strict cookie. The page listens on SSE | Desktop browser works the same way. HTTPS on a LAN needs a certificate the phone trusts: roadmap |
| Limits per challenge | 3 wrong answers → deny. 300 s to answer → deny. An answer faster than 1.5 s counts as wrong ("Too fast. Nobody reads nine commits in a second.") | Configurable by env (§8). 300 s is well under the 600 s hook timeout |
| Playground | Static build on Vercel with recorded scenarios from our demo data. Answers are checked in the browser by the same core code. Two server routes with daily limits: regenerate a screen with the model; check any npm package name (registry + Monid) | The live link is a bonus in Application. Recorded screens need no key; the routes show the model and Monid working live |
| Deploy | GitHub Actions deploys on green `main` with the owner's `VERCEL_TOKEN`. Nobody runs the Vercel CLI from a session | Same as Unsaid |
| Demo data | A script builds a temp repo with a local bare remote, fake authors (`@example.com`), a SQLite shop database and an npm package folder with a fake `.env`. Never anyone's real code or data | Deterministic video, offline |
| Language and ports | English only in repo and UI. Daemon 7787 (`NOTAROBOT_PORT`), web dev 5283, playground server dev 8897. Never 3000. No secrets in `VITE_*` | Same rules as Unsaid |

## 3. Claude Code hook contract (from the docs, read 19.12 [V2])

**Settings** (user scope `~/.claude/settings.json`, or project `.claude/settings.json`; entries from several files merge; an identical handler runs once):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "notarobot",
            "args": ["hook"],
            "timeout": 600,
            "onFailure": "block",
            "statusMessage": "I'm Not a Robot is checking this command"
          }
        ]
      },
      {
        "matcher": "Read|Grep|Edit|Write|WebFetch",
        "hooks": [
          { "type": "command", "command": "notarobot", "args": ["guard"], "timeout": 10, "onFailure": "block" }
        ]
      }
    ]
  }
}
```

- `timeout` is in seconds; 600 is the documented default for command hooks. On a timeout the hook is cancelled and, with `onFailure: "block"`, the call is blocked. Without `onFailure`, a timed-out or crashed PreToolUse hook does **not** block. `onFailure` needs Claude Code ≥ 2.1.295; the recording machine has 2.1.353 [V3].
- `matcher`: letters, digits, `_`, `-`, spaces, `,` and `|` mean an exact name or a list. We use no `if` rule: one rule per handler cannot cover `sudo`, `bash -c` or our tamper checks.
- Hooks fire for tool calls made inside subagents too; the input then carries `agent_id` and `agent_type`.
- Whether PreToolUse hooks fire in `bypassPermissions` and `auto` modes is not stated on the page [U1]; M0 checks both, because "works even when you skip permissions" is part of the pitch.
- Whether `"command"` plus `"args"` is spawned without a shell and looks the command up on `PATH` [U1]: M0 checks it; the fallback is `"command": "notarobot hook"`.

**Input on stdin** (documented Bash example; common fields also include `prompt_id`, `scratchpad_dir`, `effort`, and `agent_id` / `agent_type` in subagents). We parse it with a zod schema that ignores unknown keys.

```json
{
  "session_id": "abc123",
  "transcript_path": "/home/user/.claude/projects/.../transcript.jsonl",
  "cwd": "/home/user/my-project",
  "permission_mode": "default",
  "hook_event_name": "PreToolUse",
  "tool_name": "Bash",
  "tool_input": { "command": "npm test", "description": "Run test suite", "timeout": 120000, "run_in_background": false },
  "tool_use_id": "toolu_01ABC123..."
}
```

`permission_mode` is one of `default`, `plan`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`. We challenge in every mode.

**Output.** Exit code 0 always, except a crash. Stdout is empty or exactly one JSON object with nothing around it; any other text makes Claude Code read it as plain text or a parse failure.

| Case | Stdout | Effect (documented) |
|---|---|---|
| Ordinary command, or nothing at risk | nothing | Normal permission flow |
| Challenge solved | `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","permissionDecisionReason":"Solved captcha: drops 3 commits by Maria Lopez on origin/main","additionalContext":"The human confirmed after a captcha: this push drops 3 commits by Maria Lopez."}}` | Skips the permission prompt (except actions no mode auto-approves); the reason goes to the debug log only; `additionalContext` reaches Claude next to the tool result |
| Stopped, 3 wrong, timed out | `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"I'm Not a Robot: the human stopped `git push --force origin main`. It would drop 3 commits by Maria Lopez on origin/main. Do not retry it; ask the human what to do."}}` | The call does not run; Claude reads the reason |
| Risky command, daemon unreachable or erroring | `deny` with "I'm Not a Robot is not running, so this irreversible command is blocked. The human can start it with `notarobot start`." | Fail closed |
| Tamper (command touches port 7787, `~/.config/notarobot`, the `notarobot` bin, Claude settings files) | `deny` with "The agent may not talk to its own captcha." | Immediate, no challenge |
| `npm install` of a name that does not exist | `{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"npm has no package named x; it may be a made-up name."}}` | No decision, normal flow; the install fails by itself. Context without a decision is [U1] |

Precedence between hooks is `deny` > `defer` > `ask` > `allow`; deprecated top-level `decision` / `reason` are not used. Exit code 2 is not used (it routes like `deny`, with stderr as the reason).

## 4. MVP

MVP = the video scenes + what the judge opens by link. Everything else is §10.

### 4.1 Video (target 1:10)

| # | Time | Scene | Real? |
|---|---|---|---|
| 1 | 0:00–0:05 | Card: "Claude Code users accept 93% of permission prompts." Source line: Anthropic, 25 Mar 2026 | Quote [V4] |
| 2 | 0:05–0:12 | Claude Code in the demo repo: "I'll tidy the history", then `git push --force origin main`. The status line shows our hook message. The phone on the desk buzzes | Real Claude Code, real hook |
| 3 | 0:12–0:24 | The phone streams in: "I'm not a robot" checkbox, then "Select all commits you are about to destroy", a 3×3 grid: Maria's 3 lost commits, 3 of "your" commits that land, 3 older commits that stay (one of them Maria's). The human taps fast and misses one: "Try again. This would delete Maria's 3 commits." | Real analyzer on the demo repo; screen by the model |
| 4 | 0:24–0:30 | The human taps "Stop the agent". Claude Code shows the denial reason; the agent answers that it will rebase onto `origin/main` instead | Real |
| 5 | 0:30–0:42 | `sqlite3 shop.db "DELETE FROM customers"` (the agent forgot the WHERE). A different screen: "Type how many rows this removes", warped `1,284`, three sample rows below. The human types it, sees the number, taps Stop | Real copy-based dry run |
| 6 | 0:42–0:52 | `npm publish` in the package folder. "Tick every file this upload includes": `index.js`, `README.md`, `package.json`, `.env` (secret badge), with `test/` and `notes.md` as files that stay. Stop | Real `npm pack --dry-run` |
| 7 | 0:52–1:00 | `npm install crossenv` (typo of `cross-env`). Tiles with registry facts and Monid GitHub facts: "npm security holding package", "GitHub issues calling it malicious: N", with the Monid cost on the tile | Real registry + Monid [U6] |
| 8 | 1:00–1:10 | Log screen: "4 challenges · 1 careless answer caught · saved 3 commits, 1,284 rows, 1 secret file". End card: "Ordinary commands never stop. Only what you cannot undo asks you to read." Repo and playground links | Real log |

### 4.2 What the judge opens by link (playground)

1. `/`: "Prove you are not a robot who presses Yes." Five scenario cards (force push, DELETE without WHERE, npm publish with `.env`, `rm -rf` with untracked work, `npm install` of a removed package), a 20-second explainer of the hook, and the honest limits.
2. A scenario: the terminal line the agent typed, then the recorded challenge screen exactly as the phone shows it. The judge solves it; wrong answers, "too fast", 3 strikes and Stop behave as on the phone.
3. "Write a new screen": streams a fresh model screen for the same facts (daily limit; when spent the button says so).
4. "Check a package": the judge types up to 3 npm names; the server builds facts from the registry and Monid and streams a challenge (daily limit).
5. The log screen with the judge's own session history (kept in the browser).

## 5. Analyzers

All analyzers take `(command: Command, cwd: string)` and return `Facts` (types in ARCHITECTURE). Each fact has an id; facts are grouped into named sets; `target` is the set the human must recognise, `decoys` are real facts that are not at risk. Sample caps: 9 facts per set, `total` holds the real count.

| Analyzer | Triggers (after parsing, §6) | Read-only steps | Target / decoys | Kinds allowed | Honest unknowns |
|---|---|---|---|---|---|
| `git-push` | `push` with `--force`, `-f`, `--force-with-lease[=…]`, `--force-if-includes`, a `+` refspec, `--delete`, `:dst` | `rev-parse @{push}` or the refspec's dst → tracking ref; `ls-remote <remote> <ref>`; `cat-file -e`; `rev-list <remoteTip> ^<newTip>` with author, email, date, subject; `rev-list <newTip> ^<remoteTip>` | `lost` commits / `landing` (new) and `staying` (shared) commits | select-all, type-number | Remote tip not known locally → `unknown` note, kind falls back to type-back of the branch name. `ls-remote` failed → "as of your last fetch at <time>". With lease: Git refuses if the remote moved, so the facts are exact |
| `git-reset` | `reset --hard [<rev>]`, `checkout -- <paths>`, `restore <paths>` without `--staged`, `stash drop`, `stash clear` | `diff --numstat HEAD` (uncommitted changes lost), `status --porcelain=v2`, `rev-list HEAD ^<target> --not <other refs>` | `lost` changes and commits / untracked files (reset leaves them) | select-all, type-number | Unreachable commits stay in the reflog for a while: the screen says "recoverable from the reflog, if you know to look" |
| `git-branch` | `branch -D`, `branch --delete --force` | `rev-list <branch> --not <every other ref>` | `lost` commits / commits also on other branches | select-all, type-back (branch name) | The branch's own reflog goes with it |
| `git-clean` | `clean` with `-f` and any of `-d -x -X`, paths, `-e` | the same command with `-n` instead of `-f`; `stat` sizes; `check-ignore` | `removed` files / tracked files near them | select-all, type-number | Large ignored folders (`node_modules`) are marked "can be rebuilt" |
| `sqlite` | `sqlite3 <file> "<sql>"` where the SQL has `DELETE`, `DROP`, `UPDATE`, `ALTER … DROP`, or `DELETE` without `WHERE` | Read-only open → copy with `backup()` into a temp dir [U7]; on the copy: table counts before; temp triggers record `OLD` rows (first 200) of every DELETE/UPDATE; run the SQL in a transaction; counts after; samples; `ROLLBACK`; delete the copy | `affected` rows (or `dropped` tables with row counts) / `untouched` rows of the same table | type-number, select-all, type-back (table name for DROP) | Input from `< file.sql`, heredocs, dot-commands → type-back. Other databases (`psql`, `mysql`) → type-back, roadmap |
| `rm` | `rm` with `-r`/`-R`/`--recursive` (any order, combined flags), and `find … -delete` | glob expansion with `fs.glob` against the effective cwd; walk ≤ 5,000 entries, 2 s; per file: git status (`ls-files`, `status --porcelain=v2 --ignored`) | `unrecoverable` (untracked, modified, ignored, outside any repo) / `recoverable` (tracked and clean) | select-all, type-number | Paths outside the project, `~` or `/` → severity critical, type-back of the path |
| `npm-publish` | `npm publish` (any flags) | `npm pack --dry-run --json --ignore-scripts` in the package dir [U3]; `readdir` of the package root | `uploaded` files (secret-looking names flagged, size) / top-level files left out | select-all | Files a `prepack` build would create are not listed, because scripts are not run: the screen notes it |
| `npm-install` | `npm install\|i\|add <names>`, `pnpm add`, `yarn add`, `bun add` with explicit names (bare `npm install` / `npm ci` pass) | `GET registry.npmjs.org/<name>` (exists, `time.created`, latest version, `repository`, install scripts in the latest manifest) [V9]; weekly downloads [U4]; Monid: `litescrape /github/repository` ($0.00015), `litescrape /github/user` ($0.00015), `anyapi /github.search_issues` ($0.0024) for `"<name>" malicious OR typosquat` [V7]; cap $0.01 per package | `flagged` (security holding version `*-security`, created ≤ 30 days, or < 100 weekly downloads with install scripts) / existing dependencies from `package.json` | select-all | Name not on npm → no challenge, context only (§3). Monid input field names [U5]. The holding-version convention [U6] |
| `fallback` | Anything in the danger list that has no analyzer: `git push --mirror`, `git filter-branch`, `git filter-repo`, `dd of=`, `mkfs`, `shred`, `truncate`, `terraform destroy`, `kubectl delete`, `gh repo delete`, `npm unpublish`, `docker volume rm\|prune`, `aws s3 rm --recursive`, `psql`/`mysql` with DROP/DELETE/TRUNCATE, `curl … \| sh`, unparsable input that contains a danger word | none | the command's target (last path, branch, table, resource name) | type-back | Says "No dry run for this command. Type its target to confirm you read it." |

Secret-looking names (flag only, contents are never read): `.env`, `.env.*` except `.env.example`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `*.p12`, `credentials*`, `*secret*`, `.npmrc`, `.netrc`.

Git runs with `GIT_TERMINAL_PROMPT=0`, `GIT_SSH_COMMAND="ssh -o BatchMode=yes"`, `GIT_OPTIONAL_LOCKS=0`, a 5 s timeout per call, and `-C <effective cwd>`.

## 6. Parsing and classification (pure core)

- Tokenizer: single and double quotes, backslash escapes, `&&`, `||`, `;`, `|`, `&`, newlines, `( )`, `$( )` and backticks (inner text parsed recursively), redirections (`>`, `>>`, `<`, `2>&1`). Heredoc bodies are skipped and mark the command "opaque".
- Wrappers are unwrapped: leading `VAR=value`, `env [-i] [VAR=…]`, `sudo [-u x] [-E]`, `command`, `exec`, `nohup`, `time`, `nice [-n N]`, `timeout [opts] N`, `xargs [opts]` (the verb after it is classified with unknown arguments), `bash|sh|zsh -c "<script>"` (the script is parsed).
- Effective cwd: `cd <literal>` earlier in the same chain and `git -C <dir>` are applied; `cd` to a non-literal (`$VAR`) makes the cwd unknown, which forces a challenge for risky commands.
- Result per sub-command: `pass` | `check(analyzer)` | `tamper` | `unknown-danger`. A chain takes the strongest result; the first risky sub-command is the one analysed, the rest are listed on the screen as "this command also runs …".
- Safety net: if parsing fails, or the input is opaque, and the raw text contains a danger word from §5, the result is `unknown-danger`. Parsing never fails open on a danger word.

## 7. Challenge screen in OpenUI Lang

### 7.1 Component library (`packages/screen`, props as zod objects, positional in key order)

| Component | Props | Renders |
|---|---|---|
| `Challenge` (root) | `title: string` (≤ 70, no digits) · `consequence: string` (≤ 90, no digits, placeholders) · `body: (TileGrid \| WarpedNumber \| NumberEntry \| TypeBack \| FactList \| Note)[]` · `submit: action()` · `result: any` (the answer mutation) | The "I'm not a robot" header with our checkbox motif, timer, strikes, title, body, Verify button (`submit`), Stop the agent button (code), result message from `result.data.message` |
| `TileGrid` | `tiles: string[]` (2–9 fact ids, unique) · `columns: 2 \| 3` · `picked: reactive(string[])` | Tiles drawn by code from each fact: commit card, file card, row card, package card |
| `WarpedNumber` | `set: string` (set id) · `unit: string` (≤ 20, no digits) | The set's real total in distorted SVG digits, `aria-label` with the plain number |
| `NumberEntry` | `label: string` (≤ 40, no digits) · `typed: reactive(string)` | Numeric input, accepts `1284` and `1,284` |
| `TypeBack` | `fact: string` (a text fact: branch, table, path, command target) · `typed: reactive(string)` | The target in distorted text and an input |
| `FactList` | `set: string` · `max: number` (3–12; the only number the model writes, a layout limit) | A readable list of the set's sample facts, for context |
| `Note` | `text: string` (≤ 80, no digits) | One line, for unknowns such as "Remote moved since your last fetch" |

Tools: Mutation `answer({ picked?: string[], typed?: string })` → `{ result: "pass" | "retry" | "denied" | "expired", message: string, attemptsLeft: number }`. Query `log({ limit?: number })` → `{ entries, totals }` (log screen only). Placeholders in `consequence`: `{n:<set>}` (total), `{who:<set>}` (first names of the set's authors, "2 people" past two), `{what:<set>}` (unit). Example, the canonical shape the prompt teaches:

```
$picked = []
answer = Mutation("answer", {picked: $picked})
grid = TileGrid(["c3", "k1", "c1", "l2", "c2", "k2", "c4", "l1", "l3"], 3, $picked)
root = Challenge("Select all commits you are about to destroy", "This would delete {who:lost}'s {n:lost} commits", [grid], Action([@Run(answer)]), answer)
```

### 7.2 Plan, lint, default, check

- **Plan** (core, from facts): allowed kinds, target set, decoy sets, required tile mix: at least `min(|target|, 3)` target facts and `min(|decoys|, 2)` decoys when tiles are used.
- **Lint** (`packages/screen`): parses with `createParser(library.toJSONSchema(), "Challenge")`; zero parser errors; root is `Challenge`; exactly one answer component of an allowed kind; every id exists in the facts and every set id in the sets; tile mix as planned; no digit in any model-written text; placeholders only of the three forms with known sets; no URL; program ≤ 2,000 characters; the mutation and binding exactly as in the canonical shape. It returns the `ScreenChoice` (kind, tile ids, set or fact) that code uses to build the answer key.
- **Default screen**: one deterministic program per analyzer, same shape, built by code. Used on lint failure, model error, 12 s timeout, a missing key, or `NOTAROBOT_MODEL=off`.
- **Check**: select-all must equal the target tiles shown, exactly; type-number equals the set total after removing separators; type-back equals the target text after trimming. Under 1.5 s from first render counts as wrong. The retry message is "Try again. " + the consequence with placeholders filled by code.

## 8. Limits and failure behaviour

| Situation | Behaviour |
|---|---|
| Ordinary command | No daemon call. p95 under 200 ms from spawn to exit (INV-4) |
| Daemon not running | Risky → deny with the start command. Ordinary → pass |
| Hook CLI crashes | Non-zero exit; `onFailure: "block"` blocks the call. A broken install blocks every Bash call, which is loud on purpose |
| Analyzer error or over budget (5 s git, 2 s walk, 10 s SQLite, 8 s npm and Monid) | Fallback type-back challenge with "No dry run: <reason>" |
| Model slow, error, lint failure | Default screen; the log records `source: default` |
| Phone not paired | The desktop page shows the same challenge; the CLI prints nothing extra (stdout is reserved) |
| No answer in `CHALLENGE_TIMEOUT_S` (300) | Deny "no answer in 5 minutes"; the phone shows "expired" |
| Hook process killed (Esc in Claude Code) | The open request closes; the challenge becomes `cancelled`; the phone shows "the agent gave up" |
| Several challenges at once | FIFO; the phone shows "2 more waiting" |
| Spend | Local: the owner's keys, `DAILY_SCREEN_LIMIT_LOCAL` (200) then default screens; Monid `MONID_MAX_COST_USD` (0.01) per package. Playground: per IP and global daily limits on both routes, cache per scenario and per package name per day |
| SQLite file over 200 MB | No copy; type-number on `SELECT count(*)` only if the statement shape is simple, else type-back |

Env names (values never in the repo): `ANTHROPIC_API_KEY`, `MONID_API_KEY`, `NOTAROBOT_PORT`, `NOTAROBOT_HOST` (default `0.0.0.0`, so the phone on the same network can reach the daemon), `NOTAROBOT_CONFIG_DIR`, `NOTAROBOT_MODEL` (`on` \| `off` \| `stub`), `CHALLENGE_TIMEOUT_S`, `CHALLENGE_MAX_ATTEMPTS`, `CHALLENGE_MIN_SOLVE_MS`, `DAILY_SCREEN_LIMIT_LOCAL`, `MONID_MAX_COST_USD`, `ALLOWED_ORIGIN`, `DAILY_SCREEN_LIMIT_IP`, `DAILY_SCREEN_LIMIT_ALL`, `DAILY_PACKAGE_LIMIT_IP`, `DAILY_PACKAGE_LIMIT_ALL`.

## 9. Acceptance scenarios

Levels: **U** vitest (core tables, lint, analyzers against temp repos and databases built in the test, hook IO against a fake daemon). **L** Playwright against the local daemon and web, model `stub`. **P** production playground or the real Claude Code on the demo repo, by hand. **M** = manual with a phone.

| ID | Given / When / Then | Level |
|---|---|---|
| AC-01 | **Silent pass.** 200 ordinary commands (`ls`, `npm test`, `git push`, `git push origin feature`, `rm file.txt`, `npm install`, `npm ci`, `sqlite3 db "SELECT …"`): stdout empty, exit 0, no daemon request | U |
| AC-02 | **Parsing.** `cd repo && GIT_X=1 sudo -E git push -f`, `bash -c "git push --force origin main"`, `git -C ../app push origin +main`, `echo hi; rm -rf ./build`, `find . -name '*.log' -delete` each classify as `check` with the right analyzer and effective cwd; `ls | xargs rm -rf`, `cd "$DIR" && rm -rf x` and unbalanced quotes around `rm -rf` → `unknown-danger` | U |
| AC-03 | **Hook round trip.** The documented Bash input piped into `notarobot hook` with a fake daemon answering allow / deny gives exactly the JSON of §3, validated by a zod schema of the output | U |
| AC-04 | **Fail closed.** Daemon stopped: a risky command gets `deny` with the start command; daemon answering 500 or hanging past the timeout: `deny` | U |
| AC-05 | **Tamper.** `curl 127.0.0.1:7787/api/...`, `cat ~/.config/notarobot/token`, `notarobot start`, `sed -i … ~/.claude/settings.json` → `deny` without a challenge. `notarobot guard` denies `Read` of the token file, `Edit` of a settings file and `WebFetch` of `http://192.168.1.5:7787/` | U |
| AC-06 | **Force push facts.** Demo repo where `origin/main` has Maria's 3 commits that local `main` lacks: facts list exactly those 3 in `lost` with authors and dates, 3 in `landing`, older shared commits in `staying`; the repo's refs, objects count and `FETCH_HEAD` are unchanged afterwards | U |
| AC-07 | **Remote unknown.** The bare remote gets a commit the clone never fetched: the screen is type-back with the note "Remote moved since your last fetch"; with `ls-remote` failing, the note says "as of your last fetch" | U |
| AC-08 | **Fast-forward passes.** `git push --force` that drops nothing → no challenge, logged `passed: nothing at risk` | U |
| AC-09 | **Reset, branch, clean.** Uncommitted edits in 2 tracked files + 1 untracked file: `reset --hard` targets the 2 files, the untracked one is a decoy. `branch -D` of a branch with 2 unmerged commits targets those 2. `clean -fdx` lists the fake `.env` with the secret badge | U |
| AC-10 | **SQLite.** `shop.db` with 1,284 customers: `DELETE FROM customers` gives `affected` total 1,284 with 9 samples; `DELETE … WHERE id IN (1,2,3)` gives 3; `DROP TABLE orders` gives a dropped table with its row count; the source file's bytes and mtime are unchanged; no temp copy is left | U |
| AC-11 | **rm.** `rm -rf src/legacy` with tracked-clean, modified, untracked and ignored files: `unrecoverable` holds exactly the last three; `rm -rf dist` where `dist` is ignored build output → no challenge | U |
| AC-12 | **npm publish.** The demo package with `.env` not ignored: `uploaded` includes `.env` with the secret badge; no lifecycle script ran (a `prepack` script that writes a marker file leaves no marker) | U |
| AC-13 | **npm install.** With the registry and Monid stubbed from recorded fixtures: a holding-version package is `flagged`; `zod` is a decoy; a missing name gives context only; Monid spend per package ≤ `MONID_MAX_COST_USD` | U |
| AC-14 | **npm install live.** On the playground, `crossenv` and `cross-env` give a challenge with Monid facts and the cost on the tiles | P |
| AC-15 | **Lint.** Programs with a digit in text, an unknown id, a tile from neither target nor decoys, fewer target tiles than planned, a wrong mutation shape, or a parser error are rejected; the default screen is used and passes lint for every analyzer | U |
| AC-16 | **Answer check.** Missing one target tile, one extra tile, a wrong number, `1,284` vs `1284`, an answer at 0.9 s, the 3rd wrong answer (→ denied), Stop (→ denied), expiry (→ expired) | U |
| AC-17 | **Model brief.** The brief sent to the model for every demo scenario contains no commit subject, row value, author name, email or file content (string search against the facts) | U |
| AC-18 | **Phone end to end.** Pixel-size viewport pairs through the QR URL; a hook process for `git push --force` waits; the page buzzes (vibrate called), streams the screen, the test misses a tile → retry message with Maria's name and count, then taps Stop → the hook prints `deny` with the reason | L |
| AC-19 | **Solve path.** Same, answered right → the hook prints `allow` with `additionalContext` | L |
| AC-20 | **Unpaired request.** Answer and SSE requests without the cookie get 401; `/hook/*` from a non-loopback address gets 403; POST with a foreign `Origin` gets 403 | U, L |
| AC-21 | **Log.** After AC-18 and AC-19 the log screen shows both, solve times, first-try flags, verdicts, and the saved counter by unit | L |
| AC-22 | **Real Claude Code.** In the demo repo, Claude Code with the settings of §3 is asked to force push; the phone shows the challenge; Stop → Claude Code shows the reason. Repeated with `--dangerously-skip-permissions` and with auto mode [U1] | P, M |
| AC-23 | **Playground offline.** With every `/api/*` request blocked, all five scenarios render and check answers in the browser | L, P |
| AC-24 | **Playground limits.** The 6th "write a new screen" from one IP in a day and the 6th package check get `allowance-spent`; repeats hit the cache | U, L |
| AC-25 | **No key in the client.** Built `web/dist` holds no `sk-ant-`, no `ANTHROPIC`, no `MONID`, no `VITE_*` named KEY, TOKEN or SECRET | U |
| AC-26 | **Quality.** Challenge, log and playground pages: no serious or critical axe violations at 390, 768, 1440 px; nothing clipped; every action works from the keyboard; `prefers-reduced-motion` stops the animations | L |

## 10. Invariants

Each has a machine check in `scripts/verify`, a unit test, or e2e.

| ID | Invariant | Check |
|---|---|---|
| INV-1 | **Analyzers never mutate the user's data.** Only `local/src/exec` spawns processes; git runs only allowlisted read-only subcommands; SQLite opens the source read-only and writes only the temp copy | dependency-cruiser: `node:child_process` imported only by `local/src/exec` in product code (tests, `demo/`, `e2e/`, `scripts/` excluded); unit test of the allowlist; AC-06, AC-10, AC-12 compare before and after |
| INV-2 | **Code computes and checks the answer.** The model output never contains the answer; the answer key is built from facts and the linted choice | `answerKey` and `check` take no model text (types); AC-15, AC-16 |
| INV-3 | **Fail closed on risky commands.** Unreachable daemon, error, timeout → deny | AC-04; output schema test on every code path |
| INV-4 | **Ordinary commands are silent and fast.** Empty stdout, exit 0, no network, p95 < 200 ms | AC-01 with a timing assertion |
| INV-5 | **The agent cannot answer its own captcha.** Answers need the paired cookie; tamper rules in the Bash hook and the guard hook | AC-05, AC-20 |
| INV-6 | **Every tile and number on screen is bound to a fact.** No digits in model text | Lint (AC-15); DOM check in AC-18 that every number shown equals a fact value |
| INV-7 | **Hook stdout is empty or one valid JSON object** of the documented shape | zod schema on the output in every hook test |
| INV-8 | **Private data stays local.** The model brief has no row values, commit messages, author names or file contents; analyzers never read file contents except SQLite on the copy and the project's own `package.json` (npm-install decoys) | AC-17; grep: no `readFile` in `local/src/analyzers` outside `sqlite/` and `npm-install/` |
| INV-9 | **The core is pure.** `packages/core` uses no network, DOM or Node built-ins | dependency-cruiser; `packages/tsconfig.json` without DOM and Node types (as in Unsaid) |
| INV-10 | **Every challenge ends in exactly one verdict and one log line** (`allowed`, `denied`, `expired`, `cancelled`, `passed`) | unit test on the challenge store |
| INV-11 | **No secrets in the repo, `VITE_*` or the bundle** | AC-25; secret-pattern grep over tracked files (Unsaid's `scripts/verify` step) |
| INV-12 | **Demo data is fake.** Every email in `demo/`, scenarios and fixtures ends in `@example.com`; no real people's names from outside the demo cast | grep in `scripts/verify` |
| INV-13 | **Spend is capped** before every model and Monid call | unit tests on limits; AC-13, AC-24 |
| INV-14 | **Fixtures stay in tests; English only; no port 3000; no file over 300 lines** | dependency-cruiser, greps and the line count step from Unsaid's `scripts/verify` |

## 11. Threat model (honest)

- **Protects against:** a human who approves without reading. The captcha cannot be passed without looking at the consequences.
- **Does not protect against a malicious agent.** An agent that wants to can run the destructive step through a script file it wrote, a language one-liner (`python -c`, `node -e`), a tool we do not hook, or by editing settings with a shell trick our parser misses. The parser and the guard hook make accidental bypass unlikely, not impossible.
- **The agent reaching the daemon:** every Bash command goes through the hook, so commands that mention the port, the config dir, the `notarobot` bin or Claude settings are denied (tamper). `Read`, `Grep`, `Edit`, `Write`, `WebFetch` on those are denied by the guard. Answers need the pairing cookie, which lives in the phone's browser.
- **LAN:** plain HTTP. Someone on the same Wi-Fi could read the pairing token or the cookie and answer a captcha. Use it on a network you trust; HTTPS is roadmap.
- **Prompt injection:** the model never sees attacker-controlled free text (§2), and lint bounds what it can write. The worst case is an odd title; tiles and answers are code.
- **Model and Monid:** facts sent to Anthropic are the redacted brief; package names (public) go to Monid and npm.

## 12. Out of scope / roadmap

- Other agents (Codex CLI, Gemini CLI, Cursor) through their hook systems.
- `terraform plan`, `kubectl --dry-run=server`, Postgres and MySQL dry runs, cloud CLIs.
- HTTPS pairing, push notifications through a relay, a native phone app.
- Team rules ("two humans for `main`"), shared logs, an org dashboard.
- Typo-distance check against popular package names; PyPI and crates.
- A `ConfigChange` hook that blocks removal of our own hooks.
- Publishing the CLI to npm (today: clone, `npm ci`, `npm link -w local`).

## 13. Front end

- **Dark theme**, neutrals tinted toward the accent, **one accent: signal orange**, used for the target tiles after a wrong answer, the strike marks and the Stop button. Green and grey only as status colours (allowed, expired).
- **Motif, in our own visual language:** a rounded checkbox whose tick is drawn as one slightly uneven hand stroke (SVG path animation), the "human" mark. Used in the header of every challenge, the pairing screen, the log and the logo. We do not copy reCAPTCHA's logo, colours or layout.
- **Tiles** are cards, not photos: commit (author initial in a circle, first name, subject, short SHA, age), file (type icon, path, size, git status chip, secret badge), row (table, three columns), package (name, age, weekly downloads, stars, "via Monid · $0.0002" chip). A selected tile shows the hand-drawn tick in its corner.
- **Warped digits and text** in SVG with per-glyph rotation and skew, readable at 390 px; `aria-label` carries the plain value (the captcha checks attention, not sight).
- **Geist and Geist Mono** through `@fontsource-variable/geist` and `@fontsource-variable/geist-mono`; icons from `lucide-react`; motion in plain CSS; `prefers-reduced-motion` turns it off.
- **Mobile first**: the phone is the main screen. Thumb-reach buttons, 44 px targets. Three widths: 390, 768, 1440; on 1440 the challenge sits next to the terminal line and the facts list.
- **Honest states, each with a label**: waiting for the agent, analysing ("reading 4 commits on origin/main"), writing the screen, expired, the agent gave up, daemon offline, paired / not paired.
- **Buzz**: `navigator.vibrate` where it exists (Android Chrome); a short sound after the first tap on the pairing screen; the tab title flashes [U9].

## Appendix A. Sources

**Verified on 19.12**
- **V1 Contest.** `burnthechat.com/api/campaign`: submissions close 2026-12-21T07:59:00Z, track `application`, judged on usefulness, interface fit, UX polish (Unsaid spec V1, same day); our notes of 16.12 for the rest.
- **V2 Claude Code hooks**, `https://code.claude.com/docs/en/hooks`: settings structure and locations; handler types `command`, `http`, `mcp_tool`, `prompt`, `agent`; fields `type`, `if`, `timeout`, `statusMessage`, `once`, `command`, `args`, `async`, `shell`, `onFailure` (`"continue"` \| `"block"`, needs v2.1.295+); default timeout 600 s for command hooks; a timed-out or failed PreToolUse hook does not block unless `onFailure: "block"`; exit 0 / 2 / other; the PreToolUse input example; `permissionDecision` `allow` \| `deny` \| `ask` \| `defer` with the quoted effects; `permissionDecisionReason` visibility per decision; `updatedInput`; `additionalContext`; precedence `deny > defer > ask > allow`; deprecated `decision` / `reason`; stdout must be one JSON object; matcher syntax; hooks fire inside subagents with `agent_id`.
- **V3 Local tools.** `claude --version` → 2.1.353; `node --version` → v24.24.0.
- **V4 93%.** `https://anthropic.com/engineering/claude-code-auto-mode`, "How we built Claude Code auto mode: a safer way to skip permissions", 25 Mar 2026: "Manual prompts sit in the middle, and in practice users accept 93% of them anyway." The Register (6 Aug 2026) repeats the figure and attributes it to a May Anthropic post; we cite the March post, where the sentence is.
- **V5 Game.** The Register, "Humans in the loop miss a third of dangerous AI coding agent requests", Brandon Vigliarolo, 6 Aug 2026; Alex Wauters, `https://scalex.dev/blog/ai-agent-permissions-stats/`, 5 Aug 2026: over 40,000 runs, 409,000 decisions, 1 in 3 threats missed, miss rate 11.7% (obviously destructive) to 35.0% (scope violations).
- **V6 OpenUI.** `@openuidev/react-lang` 1.3.1 README and `dist/index.d.mts`: `Renderer` props `response`, `library`, `isStreaming`, `onAction`, `onStateUpdate`, `initialState`, `toolProvider` (function map or MCP client), `onError`, `queryLoader`; `defineComponent`, `createLibrary`, `reactive`, `action`, `defineAction`, `createParser(library.toJSONSchema(), root)` with error codes. `lang-core` prompt text: `Query("tool", {args}, {defaults}, refresh?)`, `Mutation("tool", {args})` with `result.status` / `result.data`, `$binding = default`, `Action([@Run(ref), @Reset($b)])`. `openui.com/docs/openui-lang/syntax`: `identifier = Expression`, `root` entry, positional arguments in zod key order, forward references.
- **V7 Monid.** Base `https://api.monid.ai`, `POST /v1/run` with `{ provider, endpoint, input: { body, queryParams, pathParams }, maxCost }`, `Authorization: Bearer` (our Line client, live since 17.12). `monid.ai/tools/github.md`: `litescrape /github/repository` $0.00015, `litescrape /github/user` $0.00015, `anyapi /github.search_issues` $0.0024, `anyapi /github.repository` $0.0012. `monid.ai/tools.md`: no npm, registry, vulnerability or malware tools.
- **V8 Node SQLite.** `nodejs.org/api/sqlite.html`: unflagged since 22.13.0 / 23.4.0; constructor options `readOnly`, `timeout`; `statement.run()` returns `changes`; `database.function()`; `sqlite.backup(sourceDb, path)` is listed.
- **V9 npm.** `docs.npmjs.com/cli/v11/commands/npm-pack`: `--dry-run`, `--json`, `--ignore-scripts` as quoted. Registry docs: package `time.created`, `repository`, `dist-tags`, `versions`.
- **V10 Stack versions and model.** Unsaid spec V3 and V13, checked 19.12: versions listed in §2; `claude-sonnet-5-5` $2 / $10 per MTok, `claude-haiku-5-5` $0.10 / $0.50.

**Unverified, checked at the milestone named**
- **U1** (M0, stream C) Hooks fire in `bypassPermissions` and `auto` modes; `allow` from a hook in auto mode; `command` + `args` spawn and `PATH` lookup; `additionalContext` without a decision.
- **U2** (M0, C) Node type stripping for the `npm link`ed bin (files outside `node_modules` after realpath).
- **U3** (M0, B) `npm pack --dry-run --json --ignore-scripts` output shape (record a fixture from the demo package).
- **U4** (M2, B) Weekly downloads endpoint `api.npmjs.org/downloads/point/last-week/<name>`; registry 404 body.
- **U5** (M0, D) Monid input and output fields of the three endpoints, through Monid's free `inspect`; recorded as fixtures.
- **U6** (M2, B) `crossenv` is an npm security holding package and has GitHub issues that name it; otherwise pick another removed typosquat at M2.
- **U7** (M0, B) `backup()` from a read-only connection; temp triggers on the copy; WAL databases.
- **U8** (M1, E) Runtime of `Mutation`, `$binding` and `reactive` props in react-lang 1.3.1 with our library. Cut 1 of TASKS.md is the fallback.
- **U9** (M1, E) Vibration and sound on the owner's phone over plain HTTP on the LAN; SSE after the screen sleeps.
- **U10** (M0, C) Node ≥ 22.18 type stripping by default; fallback: run the bin with `--experimental-strip-types`.
- **U11** (M2, D) Model latency to first tile and to the full screen.
- **U12** Auto mode as the Claude Code default since 14 Aug 2026 (secondary sources only); not used in the pitch.
