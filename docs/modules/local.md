# local: the `notarobot` bin

Owner: stream C. Map: `docs/architecture/ARCHITECTURE.md`.

## Entry

`local/bin/notarobot.mjs` → `main(args)` in `local/src/cli/index.ts`. Node 22.18 or newer runs the `.ts` sources directly with type stripping; the bin turns on Node's compile cache (`module.enableCompileCache()`), because the hook starts before every Bash call. `main` imports each subcommand's module only when it runs, so `hook` never loads the daemon.

| Subcommand | Today | Stdout |
|---|---|---|
| `hook` | The PreToolUse hook for Bash: `docs/modules/hook.md` | Nothing or one JSON object, never anything else |
| `guard` | The second hook, on Read, Grep, Edit, Write, WebFetch: `docs/modules/hook.md` | Same rule as `hook` |
| `start` | The daemon: `docs/modules/daemon.md` | QR, links, errors |
| `hook-config` | Prints the settings of SPEC §3 (both hooks) as JSON | The JSON |

## Environment

| Name | Default | Read by |
|---|---|---|
| `NOTAROBOT_PORT` | `7787` | every subcommand (the hook posts to `127.0.0.1:<port>`) |
| `NOTAROBOT_CONFIG_DIR` | `~/.config/notarobot` | every subcommand; tests point it at a temp dir |
| `NOTAROBOT_HOST` | `0.0.0.0` | `start`; `127.0.0.1` keeps the daemon off the LAN |

## Install path (U2, U10, answered 19.12)

`npm ci && npm link -w local` puts `notarobot` on `PATH` as `<prefix>/bin/notarobot → <prefix>/lib/node_modules/@notarobot/local/bin/notarobot.mjs → <repo>/local`. Node resolves the main module through the symlinks (no `--preserve-symlinks-main`), so the `.ts` files load from `<repo>/local/src`, outside any `node_modules`, and type stripping accepts them. Checked on Node 24.24.0 with `npm_config_prefix=<temp dir> npm link -w local`, then `notarobot hook` and `notarobot nope` from that `PATH`. No `--experimental-strip-types` flag is needed (U10).

## Pinned dependencies

| Package | Version | Pinned | Why |
|---|---|---|---|
| `qrcode` | 1.5.4 | 19.12 (npm `latest`) | Terminal QR and the desktop pairing image |
| `@types/qrcode` | 1.5.6 (dev) | 19.12 | Types for the strict typecheck; `qrcode` ships none |
| `zod` | 4.6.7 | 19.12 (same as the packages) | The hook's stdin and stdout schemas |
