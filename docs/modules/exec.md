# exec: the only process spawner

Owner: stream B. Map: `docs/architecture/ARCHITECTURE.md`. Only this module imports `node:child_process` in product code (INV-1).

## API (`local/src/exec/index.ts`)

| Export | What it does |
|---|---|
| `git(cwd, args, opts?: { timeoutMs?, signal? })` | Runs `git -C <cwd> <args>` with `GIT_ENV`, default timeout 5 s. Rejects before spawning when `readOnlyGit(args)` is false. Resolves `{ code, stdout }` for any exit code; rejects on timeout, abort, a missing binary or more than 64 MB of output |
| `npmPackDryRun(dir, opts?)` | `npm pack --dry-run --json --ignore-scripts` in `dir` (also `npm_config_ignore_scripts=true`), default timeout 8 s; resolves with the parsed JSON, rejects on a non-zero exit |
| `findDryRun(cwd, args, opts?)` | `find <args>` with `-delete` replaced by `-print0`, default timeout 2 s; resolves the listed paths (also when find exits 1 on an unreadable folder). Rejects without `-delete` and before spawning on `-exec`, `-execdir`, `-ok`, `-okdir`, `-fprint`, `-fprint0`, `-fprintf`, `-fls` |
| `readOnlyGit(args)` | The allowlist check, exported for tests and callers that want to know before calling |
| `GIT_ENV` | `GIT_TERMINAL_PROMPT=0`, `GIT_SSH_COMMAND="ssh -o BatchMode=yes"`, `GIT_OPTIONAL_LOCKS=0` (SPEC §5) |

`signal` is an addition to the I-1 outline: the analyzers pass `deps.signal` so an aborted analysis kills its git calls.

## Allowlist

`rev-parse`, `rev-list`, `log`, `for-each-ref`, `ls-remote` (no `-u`), `cat-file`, `merge-base`, `status`, `diff`, `ls-files`, `check-ignore`; `clean` only with `-n`/`--dry-run` and never `-f`/`--force` (also inside a flag group such as `-fdx`); `config --get <key>` only; `symbolic-ref` with at most one non-option argument and no `-d`/`--delete`/`-m`.
Everywhere: `--output`, `--upload-pack`, `--receive-pack`, `--exec` are refused. The first argument must be the subcommand, so global options such as `-c` cannot sneak in.
`GIT_OPTIONAL_LOCKS=0` keeps `git status` from refreshing the index.

Test: `local/src/exec/index.test.ts` (push, fetch, reset, gc, update-ref, clean -f and friends throw before spawning).
