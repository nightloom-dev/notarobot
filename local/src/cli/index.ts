// `notarobot <subcommand>`. Stdout belongs to Claude Code for `hook` and `guard`: nothing or one
// JSON object (INV-7), so every message here goes to stderr. Each subcommand is imported on use, so
// the hook never loads the daemon (INV-4). Written by stream C.
import { homedir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

const USAGE = "usage: notarobot hook | guard | start | hook-config";

/** Port, config dir and home from the environment: NOTAROBOT_PORT, NOTAROBOT_CONFIG_DIR. */
function env() {
  const home = homedir();
  return {
    port: Number(process.env.NOTAROBOT_PORT) || 7787,
    configDir: process.env.NOTAROBOT_CONFIG_DIR || join(home, ".config", "notarobot"),
    home,
  };
}

/** The settings of SPEC §3, for `.claude/settings.json` (project) or `~/.claude/settings.json` (user). */
export const HOOK_CONFIG = {
  hooks: {
    PreToolUse: [
      {
        matcher: "Bash",
        hooks: [
          {
            type: "command",
            command: "notarobot",
            args: ["hook"],
            timeout: 600,
            onFailure: "block",
            statusMessage: "I'm Not a Robot is checking this command",
          },
        ],
      },
      {
        matcher: "Read|Grep|Edit|Write|WebFetch",
        hooks: [{ type: "command", command: "notarobot", args: ["guard"], timeout: 10, onFailure: "block" }],
      },
    ],
  },
};

/** Runs one subcommand and resolves with the process exit code. */
export async function main(args: string[]): Promise<number> {
  switch (args[0]) {
    case "hook": {
      const { runHook } = await import("../hook/index.ts");
      process.stdout.write(await runHook(await text(process.stdin), env()));
      return 0;
    }
    case "start": {
      const { serve } = await import("../daemon/index.ts");
      try {
        await serve(env());
        return 0;
      } catch (err) {
        console.error(`notarobot start: ${(err as Error).message}`);
        return 1;
      }
    }
    case "guard": {
      const { runGuard } = await import("../guard/index.ts");
      process.stdout.write(runGuard(await text(process.stdin), env()));
      return 0;
    }
    case "hook-config":
      console.log(JSON.stringify(HOOK_CONFIG, null, 2));
      return 0;
    default:
      console.error(USAGE);
      return 2;
  }
}
