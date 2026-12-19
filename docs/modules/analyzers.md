# analyzers: read-only dry runs → Facts

Owner: stream B. Map: `docs/architecture/ARCHITECTURE.md`. Spec: SPEC §5. Processes go through `local/src/exec` only (INV-1); files are read with `stat` and `readdir` only, except `sqlite/` (the temporary copy) and `npm-install/` (the project's `package.json`) (INV-8).

## API (`local/src/analyzers/index.ts`)

`analyze(c, deps)` with `deps = { lookupPackages, now, signal, sessionCwd }` never throws. `sessionCwd` is an addition to the I-1 file (ARCHITECTURE already lists it): the analysis runs in `command.cwd ?? sessionCwd`, and `Facts.cwd` is that directory. Each analyzer has a whole budget (git ones 8 s with 5 s per git call, `rm` 4 s, `sqlite` 10 s, npm 8 s); `deps.signal` or a spent budget aborts it.

**Fallback** (an `unknown-danger` input, the `fallback` analyzer, any analyzer error or spent budget): `analyzer: "fallback"`, one text fact `{ id: "t1", kind: "text", label: "target", value }`, `sets: []`, `target: ""`, `decoys: []`, `typeBack: "t1"`, `notes: ["no-dry-run"]`, `atRisk: 1`. The value is `Classified.target` for `unknown-danger`, else core's `targetOf(command)`, so it always matches what `classify` would say.

**Nothing at risk:** `atRisk: 0` means the command passes with no challenge.

### Analyzers

Every sample set holds at most 9 fact ids; `total` is the real count. Decoy sets appear only when not empty. `tests: local/src/analyzers/*/index.test.ts`; `local/src/analyzers/index.test.ts` runs the demo scenarios through core `plan`, `answerKey`, `brief` and the screen package's `defaultScreen` + `lint`.

| Analyzer | Target set / decoys | Fact ids | Notes, type-back, nothing at risk |
|---|---|---|---|
| `git-push` | `lost` (always) / `landing`, `staying`, unit `commits` | `c…` lost, `l…` landing, `k…` staying, newest first | `t1` branch. `remote-moved` (remote tip not in this clone; `lost` is the tracking-ref view, `atRisk ≥ 1`; core's plan allows only type-back). `as-of-last-fetch` (`ls-remote` failed). Pass: fast-forward, new branch, tag, `-n` |
| `git-reset` | `lost` unit `changes` (edited files `f…`, then commits `c…` no other branch holds) / `kept` untracked files `u…` | | `reflog-recoverable` when commits are lost. `reset --hard [<rev>]` diffs `HEAD`; `checkout [<rev>] -- <paths>` and `restore` (worktree from the index, or from `--source`, `HEAD` with `--staged`); `stash drop` one entry, `stash clear` all (`c…`, `--no-walk` / `-g refs/stash`). Pass: nothing changed |
| `git-branch` | `lost` / `staying`, unit `commits` | `c…`, `k…` | `t1` branch (the first that loses something). `lost` = `refs/heads/<b> --not` every other ref (HEAD and remotes included). `-r` reads `refs/remotes/`. Pass: merged, missing or current branch |
| `git-clean` | `removed` / `kept` (tracked files in the same folders), unit `files` | `f…`, `k…` | Runs `git clean -n` with the same flags minus `-f`, `-i`, `-q` (`-e x` → `--exclude=x`). Folders are one fact (`dir`, size from a capped walk). `rebuildable` = ignored and named `node_modules`, `dist`, `build`… `atRisk` counts the non-rebuildable ones |
| `sqlite` | `affected` unit `rows` / `untouched` (same table); DROP: `dropped` unit `tables` / `kept` | `r…`, `u…`; `d…`, `k…` | `t1` table. Rows: `rowid` and the first 4 columns cut to 40 chars. `untouched` only when exact (DELETE, or UPDATE of ≤ 200 rows). DROP → `severity: "critical"` (core plan: type-back first), `atRisk` = rows in dropped tables (≥ 1). Pass: 0 rows matched, `-readonly`, `:memory:`, a missing file (sqlite3 would create it). Fallback: stdin or heredoc SQL, dot-commands, `-cmd`/`-init`, `ATTACH`/`DETACH`/`VACUUM`, any SQL error on the copy (our triggers can make a valid `ALTER` fail), a dropped column, a file over 200 MB |
| `rm` | `unrecoverable` (modified, untracked, ignored, outside any repo) / `recoverable` (tracked clean, or ignored and rebuildable) | `f…`, `k…` | `t1` path. Operands after the flags (all after `--`), `~` expanded, globs through `fs.glob`; `find … -delete` through exec's `findDryRun` (`-delete` → `-print0`; folders skipped: `-delete` only removes empty ones). Folders git reports ignored as a whole are one fact and are not entered. Walk ≤ 5,000 entries and 2 s, else fallback. A path that is `/`, `~` or outside `sessionCwd` → only `t1` with that path, `outside-project`, `severity: "critical"`, `atRisk: 1`. Pass: only clean or rebuildable files |
| `npm-publish` | `uploaded` / `left-out` (top-level entries npm skips), unit `files` | `f…`, `k…` | Always `scripts-not-run`. Secrets sort first with `secret: true`. `severity` stays `high`: core's plan would turn `critical` into type-back only. Pass: `--dry-run`. Fallback: workspaces, a tarball or URL |
| `npm-install` | `flagged` / `fine` (asked for, not flagged), `installed` (project dependencies); `missing` (not on npm) is context, never a decoy | D's ids `npm:<name>` | `lookupPackages` gets the asked names plus up to 3 project dependencies (ids stay unique) with `maxCostUsd` = `MONID_MAX_COST_USD` or 0.01. Flagged: holding version, created ≤ 30 days before `now()`, or < 100 weekly downloads with install scripts. `atRisk` = flagged count, so only missing names → `atRisk: 0` and C prints the "npm has no package named …" context from the `missing` set. A lookup that rejects → fallback |

`git-push` details: forced = `--force`/`-f`, a `+` refspec, `--delete`/`:dst`, or a lease. Destination from the refspec, else `@{push}`, else the current branch. Remote tip from `ls-remote -- <remote> <refs>` (5 s); a lease uses the tracking ref or the given expect value and skips `ls-remote` (Git refuses if the remote moved, so the facts are exact). `lost` = `<remoteTip> ^<newTip>` (delete: `<remoteTip> --not` every other ref), `landing` = `<newTip> ^<remoteTip>`, `staying` = history from the boundary of the lost range. A new branch, a tag, `-n`/`--dry-run`, an unforced refspec or a fast-forward → `atRisk: 0`. `--mirror` and `--prune`, an unknown remote name, a detached HEAD without a refspec, or an unreadable remote without a tracking ref → fallback.

Honest limits: `find -delete` also implies `-depth` (which turns `-prune` off); the dry run keeps `-prune` working. A `git clean` path with non-ASCII characters is shown as git quotes it. Budgets are enforced by `AbortSignal`; a synchronous SQLite statement on a large copy finishes before the abort lands (the 200 MB cap bounds it).

## Demo data (`demo/`)

`node demo/make-demo.ts [dir]` builds the demo in `dir` or a new temp dir and prints the paths. `makeDemo({ dir?, now? })` returns `{ root, origin, shop, db, pkg }` for tests; `copyDemo(d)` copies a built demo (fast) for tests that change it. Git runs with `GIT_CONFIG_GLOBAL=/dev/null`, so the machine's signing and hooks never apply; commit dates are relative to `now`.

| Path | What is there |
|---|---|
| `origin.git` | Bare remote, branch `main` |
| `shop/` | Clone; `user.email` = `alex.morgan@example.com` ("you", Alex Morgan) |
| `origin/main` vs `main` | `origin/main` has Maria Lopez's 3 commits (5, 4, 3 hours ago) that `main` lacks; `main` has your 3 (2 h, 1.5 h, 40 min ago). Shared base: 6 commits by Dev Patel and Maria (6 to 40 days ago) |
| `spike/coupons` | 2 of your commits on no other branch (`git branch -D`) |
| `src/legacy/` | `old-cart.js` tracked clean, `old-checkout.js` modified, `migration-notes.md` untracked, `prices.cache` ignored |
| `dist/`, `node_modules/left-pad/` | Ignored, rebuildable |
| `data/shop.db` | Ignored. `customers` 1,284 rows (`id, name, email, city, created_at`), `orders` 3,917 rows (`id, customer_id, total_cents, status, created_at`) |
| `packages/receipt-kit/` | `package.json` (`receipt-kit@1.4.0`), `index.js`, `README.md`, `notes.md`, `test/`, `.npmignore` (`test/`, `notes.md`) and an ignored `.env` with `RECEIPT_API_KEY=DEMO_ONLY_NOT_A_REAL_KEY` |

Every email ends in `@example.com`; customer names are generated from first and last name lists.

## U3: `npm pack --dry-run --json --ignore-scripts` (answered 19.12, npm 11.21.3)

Fixture: `local/src/analyzers/npm-publish/fixtures/pack-receipt-kit.json`, recorded on the demo package.
- Output is a JSON array with one object per package: `id`, `name`, `version`, `size`, `unpackedSize`, `shasum`, `integrity`, `filename`, `files: [{ path, size, mode }]`, `entryCount`, `bundled`. Paths are relative to the package root; no absolute paths.
- `.env` **is** in `files`: the package's `.npmignore` replaces the repo's `.gitignore` for npm, so the `.env` that git ignores still ships. `.npmignore` itself is not listed. This is the demo's "secret file" scene.
- `--ignore-scripts` keeps `prepack` from running: a `prepack` that writes a marker file left no marker; without the flag the marker appeared. A broken `package.json` gives exit 1 and `{ "error": { code, summary, detail } }` on stdout.
- `npm_config_ignore_scripts=true` is set as well, in case a user `.npmrc` turns scripts back on.

## U7: SQLite copy, triggers, WAL (answered 19.12, Node 24.24, SQLite in Node)

- `new DatabaseSync(src, { readOnly: true })` then `await backup(ro, copy)` copies rollback-journal and WAL databases, including a WAL database whose writer is still open and not checkpointed (the copy has the rows from the `-wal` file). The source file's size and mtime are unchanged.
- A WAL database in a read-only directory without its `-shm` file cannot be opened read-only ("attempt to write a readonly database"): the analyzer falls back to type-back.
- A copy of a WAL database stays in WAL mode and writes `-wal` / `-shm` next to it, so the whole temp dir is removed afterwards.
- Temp triggers on the copy work: `CREATE TEMP TRIGGER … BEFORE DELETE ON main.customers` counted all 1,284 rows of `DELETE FROM customers` and kept the first 200 `OLD` rows (`WHERE (SELECT count(*) …) < 200`). A delete trigger turns off SQLite's truncate shortcut, so a `DELETE` without `WHERE` fires it. `ROLLBACK` restores the copy.
- `ATTACH` and `VACUUM INTO` run by default, so the agent's SQL could write outside the copy. `db.setAuthorizer` denying `SQLITE_ATTACH` and `SQLITE_DETACH` blocks both; the analyzer also refuses SQL that names `ATTACH` or `VACUUM` (Node before 24 has no `setAuthorizer`).
- The copy is opened like the `sqlite3` shell runs: `enableForeignKeyConstraints: false`, `enableDoubleQuotedStringLiterals: true`.
