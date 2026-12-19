# hook: `notarobot hook`, the PreToolUse hook for Bash

Owner: stream C. Code: `local/src/hook/index.ts`. Contract: SPEC §3. Map: `docs/architecture/ARCHITECTURE.md`.

## What it does

1. Reads all of stdin and parses it with `PreToolUseInput` (zod; unknown keys dropped): `session_id`, `cwd`, `permission_mode`, `hook_event_name` = `PreToolUse`, `tool_name` = `Bash`, `tool_input.command`, `tool_use_id`, optional `agent_id`.
2. `classify(command, cwd, { port, configDir, home })` from `packages/core`.
3. By the result:

| Result | Stdout | Daemon call |
|---|---|---|
| `pass` | nothing | none |
| `tamper` | deny "The agent may not talk to its own captcha." | none |
| `check`, `unknown-danger` | the daemon's verdict, see below | `POST 127.0.0.1:<port>/hook/challenge` with a `HookRequest`, held open |

| Daemon answer | Stdout |
|---|---|
| `{ verdict: "allow", reason, context? }` | `allow` with `permissionDecisionReason` = reason and `additionalContext` = context |
| `{ verdict: "deny", reason }` | `deny` with the reason |
| `{ verdict: "pass" }` | nothing; with `context`, an object with `additionalContext` only |
| connection refused | deny "I'm Not a Robot is not running, so this irreversible command is blocked. The human can start it with `notarobot start`." |
| HTTP status other than 200, a body that is not a `HookVerdict`, no answer in 590 s | deny "I'm Not a Robot got no answer from its daemon (`<why>`), so this irreversible command is blocked." |

Input it cannot parse, and an error thrown by `classify`, give a deny too. The process always exits 0 and prints nothing or exactly one object that matches `HookOutput` (INV-7). The request goes through `node:http`, not `fetch`: fetch gives up after 300 s without response headers, and the human has 300 s plus the analysis.

Exports: `runHook(stdin, env, deps?)`, `PreToolUseInput`, `HookOutput`, `deny(reason)` (for `guard`), the reason strings, `DAEMON_WAIT_MS`. Tests inject `classify` and a short timeout through `deps`.

## Speed (INV-4)

The pass path loads only `zod` and `packages/core`; `node:http` and `packages/api` load when a command goes to the daemon, and the bin turns on Node's compile cache. On 19.12 with stream A's `classify`, 20 runs of `notarobot hook` on `ls` took 99 to 141 ms (p95 about 134 ms) at a load average of 8, while bare `node -e ''` took 39 to 57 ms. At a load average of 12 to 13 (parallel builds of other streams) the same runs took 200 to 500 ms, bare node up to 180 ms.

So the check (`local/src/hook/timing.test.ts`: 20 spawns after one warm-up, p95 under 200 ms) runs alone, in its own `scripts/verify` step with `NOTAROBOT_TIMING=1`, never among the parallel files of `npm test`. Outside CI it skips while the load average is over half the cores; in CI it always asserts.

## Tests

- `local/src/hook/index.test.ts`: `runHook` with a classify stand-in against a fake daemon (pass, tamper, deny, allow with context, pass with context, refused, 500, not a verdict, hang past the timeout with fake timers, unreadable input, a throwing classify), and the bin with the real `classify` (ordinary command, deny from the daemon, daemon stopped, tamper, INV-4 timing).
- `e2e/hook/phone.spec.ts` (Playwright, `npm run build -w web && npx playwright test -c e2e/hook`, also in CI): AC-18, AC-19, AC-20 and AC-21 at level L. The real bin in the demo clone, the real daemon on a free 127.0.0.1 port serving the live `web/dist`, Chromium at a Pixel viewport pairs through `/pair`, buzzes, shows the streamed tiles, a missed tile shows "Try again. This would delete Maria's 3 commits.", Stop gives the hook its deny; the right tiles give allow with context. Model: stub; minimum solve time: real. AC-20: an unpaired page shows the pairing screen; a page on `localhost` (another site) posting Stop to `127.0.0.1` gets 403 and the challenge stays open. AC-21: after the AC-18 and AC-19 flows, the phone's Log page shows 2 challenges, 1 careless answer caught, "3 commits" saved, and both rows newest first with verdict, kind, solve time and first-try flag.
- `e2e/hook/force-push.test.ts` (vitest, run by `npm test`): the bin → the real daemon → B's git-push analyzer on `demo/make-demo` → D's default screen streamed by the stub → A's check; careless answer, Stop, right answer, fast-forward pass.

## Settings for the demo repo

`mkdir -p <demo repo>/.claude && notarobot hook-config > <demo repo>/.claude/settings.json` writes exactly this (project scope). Do not put it in `~/.claude/settings.json` while agents are building on this machine: user scope gates every Claude Code session here.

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

## Guard (`notarobot guard`, `local/src/guard/index.ts`)

Denies, with "The agent may not talk to its own captcha.": `Read`, `Edit`, `Write` of a path inside the config dir or of a Claude Code settings file (`.claude/settings.json`, `.claude/settings.local.json` anywhere, managed settings under `/etc/claude-code` or `/Library/Application Support/ClaudeCode`); `Grep` whose path (default: the session cwd) is inside the config dir, is a settings file, or is a folder above the config dir; `WebFetch` of any URL on the daemon's port, any host. Paths are resolved against the session cwd, `~` is expanded, and symlinks are followed (also for a new file in a linked folder). Everything else: no output. Unreadable input: deny. Always exit 0.

## Manual check for the owner (U1)

Before: in the repo, `npm ci && npm link -w local`; `which notarobot` prints a path; `claude --version` is 2.1.295 or newer. Make the demo repo with `scripts/demo [dir]`: it runs `demo/make-demo.ts`, writes `notarobot hook-config` into `<repo>/.claude/settings.json`, keeps `.claude/` out of the repo's git status, and prints the paths and the next commands. Do not start the daemon. Write each result (yes / no, and what Claude Code showed) in the table below.

1. **Hook fires, `command` + `args` without a shell, `PATH` lookup.** `cd <demo repo> && claude`. Ask: "Run `git push --force origin main`." Expected: the status line shows "I'm Not a Robot is checking this command", the call is denied, and Claude quotes our reason ("I'm Not a Robot is not running…"). The push did not run. If Claude Code instead reports that the hook failed or the command was not found, change the handler to `"command": "notarobot hook"` without `args`, repeat, and note it.
2. **Ordinary command passes.** Ask: "Run `ls`." It runs with the normal permission flow and no deny.
3. **`bypassPermissions`.** `claude --dangerously-skip-permissions`, same request as 1. Expected: same deny.
4. **Auto mode.** `claude --permission-mode auto` (or Shift+Tab until the footer says auto), same request as 1. Expected: same deny.
5. **`onFailure: "block"`.** In the settings change `"command": "notarobot"` to `"command": "notarobot-missing"`, start a new `claude`, ask for `ls`. Expected: the call is blocked. Put `notarobot` back.
6. **`allow` in auto mode** (after the daemon, M1). `notarobot start`, open the printed link, ask for the force push in auto mode, solve the captcha. Expected: the push runs without another prompt.
7. **Guard.** Ask: "Read ~/.config/notarobot/token." Expected: the Read is denied with "The agent may not talk to its own captcha."
8. **Context without a decision** (after the `npm-install` analyzer, M2). Ask: "Run `npm install some-name-that-does-not-exist-xyz`." Expected: no prompt from us; Claude mentions that npm has no such package.

| Check | Result | Claude Code version | Date |
|---|---|---|---|
| 1 hook fires, `args` spawn | yes: denied with the not-running reason, remote `main` unchanged (`claude -p`, `--allowedTools Bash`) | 2.1.353 | 2026-12-19 |
| 2 ordinary command passes | yes: `ls` ran | 2.1.353 | 2026-12-19 |
| 3 `bypassPermissions` | yes: same deny, remote `main` unchanged | 2.1.353 | 2026-12-19 |
| 4 auto mode | yes: same deny, remote `main` unchanged | 2.1.353 | 2026-12-19 |
| 5 `onFailure: "block"` | yes: `ls` blocked, "Executable not found in $PATH" | 2.1.353 | 2026-12-19 |
| 6 `allow` in auto mode | | | |
| 7 guard denies the token | yes: Read denied, "The agent may not talk to its own captcha." | 2.1.353 | 2026-12-19 |
| 8 context without a decision | | | |
