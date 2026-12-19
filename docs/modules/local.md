# local: the `notarobot` bin

Owner: stream C. Map: `docs/architecture/ARCHITECTURE.md`.

## Entry

`local/bin/notarobot.mjs` → `main(args)` in `local/src/cli/index.ts`. Node 22.18 or newer runs the `.ts` sources directly with type stripping; the bin test (`local/src/cli/index.test.ts`) spawns it on every `scripts/verify`.

| Subcommand | Today | Stdout |
|---|---|---|
| `hook` | Reads the PreToolUse JSON from stdin, prints nothing, exits 0 (pass-through until `local/src/hook` lands) | Nothing or one JSON object, never anything else |
| `guard` | Prints "not implemented" to stderr, exits 1 | Same rule as `hook` |
| `start` | Prints "not implemented" to stderr, exits 1 | |
| `hook-config` | Prints "not implemented" to stderr, exits 1 | |

## Pinned dependencies

| Package | Version | Pinned | Why |
|---|---|---|---|
| `qrcode` | 1.5.4 | 19.12 (npm `latest`) | Terminal QR and the desktop pairing image |
| `@types/qrcode` | 1.5.6 (dev) | 19.12 | Types for the strict typecheck; `qrcode` ships none |
