# core: parse, classify, plan, answer key, check, fill, brief

Owner: stream A. Map: `docs/architecture/ARCHITECTURE.md`. Spec: SPEC §5, §6, §7.2. Pure: no Node built-ins, no DOM, no network. One entry: `packages/core/src/index.ts`.

## API

| Function | What it does |
|---|---|
| `parse(text, cwd, home?)` | Shell text → `Command[]` in run order (inner `$( )` before the command that uses it). Never throws. `home` (additive, optional) expands `~` and `$HOME`; without it they stay literal and `cd ~…` makes the cwd unknown |
| `classify(text, cwd, env)` | `pass` \| `tamper` \| `check` \| `unknown-danger` for the whole text. Never throws |
| `targetOf(command)` (additive) | What the human types back when there is no dry run: SQL table, `dd` `of=`, `find` path, else the last non-option argument, else the raw text. `classify` uses it for `unknown-danger.target`; the fallback analyzer may use it for `check fallback` |
| `plan(facts)` | Allowed kinds and tile mix (SPEC §7.2) |
| `answerKey(facts, plan, choice)` | The answer, from facts and the linted choice only (INV-2). Throws on a kind outside the plan or an unknown id |
| `check(key, answer, elapsedMs, minMs)` | One verdict; strikes, Stop and expiry are the caller's |
| `fill(template, facts)` | `{n:set}` → `1,284`; `{what:set}` → unit, singular when the total is 1; `{who:set}` → the author's first name, `N people` from two authors on, `someone` with no commits |
| `brief(facts)` | Redacted model input: author slots `A1…`, file basename and buckets, row column names, text labels without values. Ages relative to `Date.now()` |

Fixtures for tests of any stream: `packages/core/src/fixtures/index.ts` (`DEMO`: force push, DELETE rows, npm publish with `.env`, `rm -rf src/legacy`, npm install `crossenv`, fallback), shaped like the demo of `docs/modules/analyzers.md`.

## Command fields

- `argv`: wrappers removed (`VAR=x`, `env`, `sudo`, `doas`, `command`, `exec`, `nohup`, `time`, `nice`, `ionice`, `stdbuf`, `timeout`, `xargs`, `bash|sh|zsh -c`, `su -c`, `eval`); quotes, escapes and `$'…'` resolved; `$VAR` and `$( )` kept as written. Directory options are folded into `cwd` and removed: `git -C` (before the subcommand), `npm --prefix|-C`, `pnpm -C|--dir`, `yarn|bun --cwd`. Other global options stay (`git -c a=b`).
- `sub`: for `git`, `npm`, `pnpm`, `yarn`, `bun`, `docker`, `kubectl`, `gh`, `terraform`, `tofu`, `aws`, past their global options.
- `raw`: the sub-command's own text, wrappers and redirections included, leading `if`/`then`/`do`/`!` dropped. Inside `bash -c "…"` it is the text inside the quotes.
- `opaque`: an argument holds an expansion we cannot resolve (`$DIR`, `$( )`, backticks), stdin is a heredoc, here-string or `< file` (not `/dev/null`), the command runs under `xargs`, a `-c` script is not literal, or the text is unterminated there.

## Session cwd (settles ARCHITECTURE's `Facts.cwd = command.cwd ?? sessionCwd`)

- `cwd` passed to `parse`/`classify` is the session cwd from the hook input. `Command.cwd` starts there and follows `cd`/`pushd <literal>` within the chain; a subshell `( … )`, `$( )` and `bash -c` do not leak their `cd`.
- `Command.cwd` is null only after `cd`/`pushd` to a non-literal, `cd -`, `popd`, `cd ~` without a home, `git -C "$X"`, `git --git-dir`/`--work-tree`.
- `classify` never returns `check` with `cwd: null` or `opaque: true`: such a risky command is `unknown-danger`. So an analyzer only meets a null cwd through the fallback path, where `Facts.cwd = sessionCwd` and the note `outside-project` applies as ARCHITECTURE says.

## Classification rules

- Tamper first: the port as a number anywhere in the text (`:7787`, `localhost 7787`), `.config/notarobot`, the configured dir or `$XDG_CONFIG_HOME/notarobot`, `.claude/settings[.local].json` or `managed-settings.json` in the text or in any argument or redirection resolved against the command's cwd (`cd ~/.claude && rm settings.json`); running `notarobot` (also via `npx`), or a path to `bin/notarobot` / `notarobot.mjs`.
- Then the first risky sub-command; `also` = the raw text of every other sub-command, in order.
- Triggers are SPEC §5, plus: `git checkout .` and `git checkout -f` (git-reset), `git push --prune` (fallback with `--mirror`), `aws s3 rb --force`, `terraform apply -destroy`, `pnpm|yarn|bun add`, `bun install <names>`, `pnpm publish` (npm-publish). Dry runs pass: `git push -n`, `git clean -n`, `npm publish --dry-run`.
- SQL clients: a write in the arguments → `sqlite` (sqlite3) or `fallback` (psql, mysql, mariadb). Stdin from a file or from a pipe other than `echo`/`printf` → `unknown-danger`; from a heredoc or `echo` → `unknown-danger` only if it writes. sqlite3 dot-commands other than the read-only ones (`.tables`, `.schema`, `.dump`…) → `unknown-danger`.
- Shells: piped from `curl`/`wget`, or an opaque `-c` script that downloads → `check fallback` on the download command. Fed a heredoc, a pipe or an opaque script → `unknown-danger` if the text holds a danger word. `bash script.sh` passes (SPEC §11: a script file is out of reach).
- Safety net: text with unbalanced quotes, parens or substitutions that holds a danger word is never `pass`. A heredoc fed to a non-interpreter (`cat > notes.md <<EOF`, a commit message in `$(cat <<'EOF' …)`) is data, so danger words in it do not count.

Tests: `classify/{pass,check,danger}.test.ts` (300+ rows), `parse/index.test.ts`, `challenge/index.test.ts` (AC-16), `brief/index.test.ts` (AC-17).
