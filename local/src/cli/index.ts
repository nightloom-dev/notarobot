// `notarobot <subcommand>`. Stdout belongs to Claude Code for `hook` and `guard`: nothing or one
// JSON object (INV-7), so every message here goes to stderr. Written by stream C.

const USAGE = "usage: notarobot hook | guard | start | hook-config";

/** Runs one subcommand and resolves with the process exit code. */
export async function main(args: string[]): Promise<number> {
  switch (args[0]) {
    case "hook":
      // Pass-through until the hook exists: read the PreToolUse JSON, print nothing, exit 0.
      for await (const _chunk of process.stdin);
      return 0;
    case "guard":
    case "start":
    case "hook-config":
      console.error(`notarobot ${args[0]}: not implemented`);
      return 1;
    default:
      console.error(USAGE);
      return 2;
  }
}
