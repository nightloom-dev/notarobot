// `notarobot guard`: the second PreToolUse hook, on Read|Grep|Edit|Write|WebFetch (SPEC §2, §11).
// Denies reading or editing the config dir (the pairing token), the Claude Code settings files
// (where the hooks live), and fetching the daemon's port. Prints nothing or one deny object; never
// throws. Written by stream C.
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { z } from "zod";
import type { ClassifyEnv } from "../../../packages/core/src/index.ts";

export const TAMPER = "The agent may not talk to its own captcha.";
const UNREADABLE = "I'm Not a Robot could not read this hook input, so the call is blocked.";

const GuardInput = z.object({
  cwd: z.string(),
  hook_event_name: z.literal("PreToolUse"),
  tool_name: z.string(),
  tool_input: z.object({
    file_path: z.string().optional(),
    path: z.string().optional(),
    url: z.string().optional(),
  }),
});

const deny = (reason: string) =>
  JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  });

/** The real path, following symlinks of the longest part that exists (a new file in a linked dir). */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
}

const within = (path: string, dir: string) => path === dir || path.startsWith(dir + sep);

/** `~/.claude/settings.json`, `<project>/.claude/settings.local.json`, managed settings. */
const isSettings = (path: string) =>
  (basename(dirname(path)) === ".claude" && /^settings(\.local)?\.json$/.test(basename(path))) ||
  within(path, "/etc/claude-code") ||
  within(path, "/Library/Application Support/ClaudeCode");

/** Whether this tool call reaches the captcha. */
function touches(input: z.infer<typeof GuardInput>, env: ClassifyEnv): boolean {
  const { tool_name: tool, tool_input: args, cwd } = input;
  if (tool === "WebFetch") {
    try {
      return Number(new URL(args.url ?? "").port) === env.port;
    } catch {
      return false; // not a URL: WebFetch fails on its own
    }
  }
  const raw = tool === "Grep" ? (args.path ?? cwd) : args.file_path;
  if (raw === undefined) return false;
  const path = real(resolve(cwd, raw.replace(/^~(?=$|\/)/, env.home)));
  const config = real(env.configDir);
  // Grep reads every file under its path, so a folder above the config dir counts too.
  return within(path, config) || isSettings(path) || (tool === "Grep" && within(config, path));
}

/** Turns one PreToolUse input into what the guard prints: "" or one deny object. */
export function runGuard(stdin: string, env: ClassifyEnv): string {
  let input: z.infer<typeof GuardInput>;
  try {
    input = GuardInput.parse(JSON.parse(stdin));
  } catch {
    return deny(UNREADABLE);
  }
  return touches(input, env) ? deny(TAMPER) : "";
}
