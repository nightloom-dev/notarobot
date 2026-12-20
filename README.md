# I'm Not a Robot

A captcha for the human, before a coding agent runs something it cannot undo.

When Claude Code is about to run `git push --force`, `DELETE FROM …` without a `WHERE`, `rm -rf` on unsaved work, or `npm publish` with a `.env` inside, your phone buzzes. Instead of a Yes button you get a captcha whose tiles are the real consequences, read from a dry run: "Select all commits you are about to destroy." One careless tap and it answers: "Try again. This would delete Maria's 3 commits." Ordinary commands never stop.

Status: in development for the Burn The Chat buildathon. The hook, daemon, analyzers and phone screen work end to end locally.

**Try it in a browser:** https://notarobot-omega.vercel.app (the five recorded reports, a live package check and screens the model writes live; no install needed).

**Demo video (49 s):** https://youtu.be/x6PGAYppStE

## How it works

1. A Claude Code `PreToolUse` hook runs `notarobot hook` before every Bash command. Ordinary commands pass at once with no output.
2. For an irreversible command, a local daemon runs a read-only dry run (git, a copy of your SQLite file, `npm pack --dry-run`, the npm registry and Monid for packages) and turns what you would lose into facts.
3. A model writes the challenge screen in OpenUI Lang with our component library. Code binds every tile and number to a fact and checks your answer; the model never knows the answer.
4. The screen streams to your phone (paired by QR on your Wi-Fi) or a desktop browser. Solve it and the command runs. Tap Stop, answer wrong three times, or wait five minutes, and Claude gets a denial with the reason.

## Install

```bash
git clone https://github.com/nightloom-dev/notarobot && cd notarobot
npm ci && npm link -w local   # puts `notarobot` on your PATH
cp .env.example .env          # add ANTHROPIC_API_KEY and MONID_API_KEY
notarobot start               # prints a QR code: scan it with your phone
notarobot hook-config         # prints the hooks block for ~/.claude/settings.json
```

The hooks block, as documented for Claude Code hooks:

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "notarobot", "args": ["hook"], "timeout": 600, "onFailure": "block" }] },
      { "matcher": "Read|Grep|Edit|Write|WebFetch", "hooks": [{ "type": "command", "command": "notarobot", "args": ["guard"], "timeout": 10, "onFailure": "block" }] }
    ]
  }
}
```

Needs Node 22.18 or newer and Claude Code 2.1.295 or newer.

## Honest notes

- It protects against approving without reading. It does not stop an agent that sets out to get around it.
- If the daemon is not running, irreversible commands are blocked, not allowed.
- Dry runs are read-only. A force push is checked against your last fetch and `git ls-remote`; when the remote has commits this machine has never seen, the screen says so.
- Your row values, commit messages and file contents never go to the model. It gets ids and structure only.
- Pairing is plain HTTP on your local network. Use it on a network you trust.
- Phones: Android vibrates on a new challenge; iPhone browsers do not vibrate, so keep the page open.

## Docs

- Spec: [docs/spec/SPEC.md](docs/spec/SPEC.md)
- Architecture map: [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md)
- Streams and milestones: [docs/TASKS.md](docs/TASKS.md)
