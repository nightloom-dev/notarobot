# analyzers: read-only dry runs → Facts

Owner: stream B. Map: `docs/architecture/ARCHITECTURE.md`. Spec: SPEC §5. Processes go through `local/src/exec` only (INV-1); files are read with `stat` and `readdir` only, except `sqlite/` (the temporary copy) and `npm-install/` (the project's `package.json`) (INV-8).

## API (`local/src/analyzers/index.ts`)

`analyze(c, deps)` with `deps = { lookupPackages, now, signal, sessionCwd }` never throws. `sessionCwd` is an addition to the I-1 file (ARCHITECTURE already lists it): the analysis runs in `command.cwd ?? sessionCwd`, and `Facts.cwd` is that directory. Each analyzer has a whole budget (git ones 8 s with 5 s per git call, `rm` 4 s, `sqlite` 10 s, npm 8 s); `deps.signal` or a spent budget aborts it.

**Fallback** (an `unknown-danger` input, the `fallback` analyzer, any analyzer error or spent budget): `analyzer: "fallback"`, one text fact `{ id: "t1", kind: "text", label: "target", value }`, `sets: []`, `target: ""`, `decoys: []`, `typeBack: "t1"`, `notes: ["no-dry-run"]`, `atRisk: 1`. The value is `Classified.target` for `unknown-danger`, else the last operand of the command (`of=` stripped for `dd`), else the raw text.

**Nothing at risk:** `atRisk: 0` means the command passes with no challenge.

### Analyzers so far

| Analyzer | Sets (target first) | Fact ids | Notes, type-back |
|---|---|---|---|
| `git-push` | `lost` (always present, may be empty), `landing`, `staying` (decoys; only when non-empty), unit `commits` | `c1…` lost, `l1…` landing, `k1…` staying, newest first, ≤ 9 each; `total` is the real count | `t1` = branch text fact, always. `remote-moved`: the remote tip is not in this clone; `lost` then holds what the tracking ref shows (context) and `atRisk ≥ 1`; **only type-back is honest** (plan in core should allow only `type-back` when this note is present). `as-of-last-fetch`: `ls-remote` failed or timed out; facts use the tracking ref |

`git-push` details: forced = `--force`/`-f`, a `+` refspec, `--delete`/`:dst`, or a lease. Destination from the refspec, else `@{push}`, else the current branch. Remote tip from `ls-remote -- <remote> <refs>` (5 s); a lease uses the tracking ref or the given expect value and skips `ls-remote` (Git refuses if the remote moved, so the facts are exact). `lost` = `<remoteTip> ^<newTip>` (delete: `<remoteTip> --not` every other ref), `landing` = `<newTip> ^<remoteTip>`, `staying` = history from the boundary of the lost range. A new branch, a tag, `-n`/`--dry-run`, an unforced refspec or a fast-forward → `atRisk: 0`. `--mirror` and `--prune`, an unknown remote name, a detached HEAD without a refspec, or an unreadable remote without a tracking ref → fallback.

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
