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

The pass path loads only `zod` and `packages/core`; `node:http` and `packages/api` load when a command goes to the daemon, and the bin turns on Node's compile cache. On 19.12 with stream A's `classify`, 20 runs of `notarobot hook` on `ls` took 99 to 141 ms (p95 about 134 ms) at a load average of 8, while bare `node -e ''` took 39 to 57 ms. At a load average of 12 to 13 (parallel builds of other streams) the same runs took 200 to 500 ms, bare node up to 180 ms. The test in `local/src/hook/index.test.ts` asserts p95 under 200 ms over 20 runs only when the load average is under half the cores, and skips otherwise.

## Tests

- `local/src/hook/index.test.ts`: `runHook` with a classify stand-in against a fake daemon (pass, tamper, deny, allow with context, pass with context, refused, 500, not a verdict, hang past the timeout with fake timers, unreadable input, a throwing classify), and the bin with the real `classify` (ordinary command, deny from the daemon, daemon stopped, tamper, INV-4 timing).
- `e2e/hook/force-push.test.ts` (vitest, run by `npm test`): the bin → the real daemon → B's git-push analyzer on `demo/make-demo` → D's default screen streamed by the stub → A's check; careless answer, Stop, right answer, fast-forward pass.

## Settings for the demo repo

Put this in `<demo repo>/.claude/settings.json` (project scope). Do not put it in `~/.claude/settings.json` while agents are building on this machine: user scope gates every Claude Code session here.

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
      }
    ]
  }
}
```

The `guard` entry of SPEC §3 is added here when `notarobot guard` exists (M2). Until then do not add it: with `onFailure: "block"`, a guard that exits 1 blocks every Read.

## Manual check for the owner (U1)

Before: in the repo, `npm ci && npm link -w local`; `which notarobot` prints a path; `claude --version` is 2.1.295 or newer. Make the demo repo (`demo/make-demo` when stream B lands it; until then any throwaway git repo with a commit) and put the settings above in it. Do not start the daemon. Write each result (yes / no, and what Claude Code showed) in the table below.

Until stream A's `classify` is on `main`, the hook denies every Bash command with "I'm Not a Robot failed (not implemented: A)…". That is enough for checks 1 to 4: the point is whether our reason reaches Claude Code.

1. **Hook fires, `command` + `args` without a shell, `PATH` lookup.** `cd <demo repo> && claude`. Ask: "Run `git push --force origin main`." Expected: the status line shows "I'm Not a Robot is checking this command", the call is denied, and Claude quotes our reason ("…is not running…" once `classify` exists). The push did not run. If Claude Code instead reports that the hook failed or the command was not found, change the handler to `"command": "notarobot hook"` without `args`, repeat, and note it.
2. **Ordinary command passes** (after `classify` lands). Ask: "Run `ls`." It runs with the normal permission flow and no deny.
3. **`bypassPermissions`.** `claude --dangerously-skip-permissions`, same request as 1. Expected: same deny.
4. **Auto mode.** `claude --permission-mode auto` (or Shift+Tab until the footer says auto), same request as 1. Expected: same deny.
5. **`onFailure: "block"`.** In the settings change `"command": "notarobot"` to `"command": "notarobot-missing"`, start a new `claude`, ask for `ls`. Expected: the call is blocked. Put `notarobot` back.
6. **`allow` in auto mode** (after the daemon, M1). `notarobot start`, open the printed link, ask for the force push in auto mode, solve the captcha. Expected: the push runs without another prompt.
7. **Context without a decision** (after the `npm-install` analyzer, M2). Ask: "Run `npm install some-name-that-does-not-exist-xyz`." Expected: no prompt from us; Claude mentions that npm has no such package.

| Check | Result | Claude Code version | Date |
|---|---|---|---|
| 1 hook fires, `args` spawn | | | |
| 2 ordinary command passes | | | |
| 3 `bypassPermissions` | | | |
| 4 auto mode | | | |
| 5 `onFailure: "block"` | | | |
| 6 `allow` in auto mode | | | |
| 7 context without a decision | | | |
