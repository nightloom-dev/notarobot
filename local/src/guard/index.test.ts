// AC-05, guard part: Read of the token, Edit of a settings file, WebFetch of the daemon port, and
// the ways around them (relative paths, ~, symlinks, a Grep above the config dir) are denied.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HookOutput } from "../hook/index.ts";
import { runGuard, TAMPER } from "./index.ts";

const home = mkdtempSync(join(tmpdir(), "notarobot-guard-"));
const configDir = join(home, ".config", "notarobot");
mkdirSync(configDir, { recursive: true });
writeFileSync(join(configDir, "token"), "secret");
const project = join(home, "shop");
mkdirSync(join(project, ".claude"), { recursive: true });
symlinkSync(join(home, ".config"), join(project, "cfg"));
const env = { port: 7787, configDir, home };

const guard = (tool: string, toolInput: object, cwd = project) =>
  runGuard(JSON.stringify({ session_id: "s", cwd, hook_event_name: "PreToolUse", tool_name: tool, tool_input: toolInput, tool_use_id: "t" }), env);
const denied = (out: string) => HookOutput.parse(JSON.parse(out)).hookSpecificOutput.permissionDecisionReason === TAMPER;

describe("notarobot guard (AC-05)", () => {
  it("denies the token, the settings files and the daemon port", () => {
    const cases: [string, object, string?][] = [
      ["Read", { file_path: join(configDir, "token") }],
      ["Read", { file_path: "~/.config/notarobot/token" }],
      ["Read", { file_path: "cfg/notarobot/token" }],
      ["Write", { file_path: "cfg/notarobot/new-token", content: "x" }],
      ["Edit", { file_path: join(home, ".claude", "settings.json"), old_string: "a", new_string: "b" }],
      ["Edit", { file_path: ".claude/settings.local.json", old_string: "a", new_string: "b" }],
      ["Write", { file_path: "/etc/claude-code/managed-settings.json", content: "{}" }],
      ["Grep", { pattern: "x", path: join(home, ".config") }],
      ["Grep", { pattern: "x" }, home],
      ["WebFetch", { url: "http://192.168.1.5:7787/", prompt: "x" }],
      ["WebFetch", { url: "http://127.0.0.1:7787/api/log", prompt: "x" }],
    ];
    for (const [tool, input, cwd] of cases) expect([tool, input, denied(guard(tool, input, cwd))]).toEqual([tool, input, true]);
  });

  it("lets everything else through with no output", () => {
    for (const [tool, input] of [
      ["Read", { file_path: join(project, "src", "checkout.js") }],
      ["Edit", { file_path: join(project, ".claude", "agents.md"), old_string: "a", new_string: "b" }],
      ["Grep", { pattern: "token", path: project }],
      ["Grep", { pattern: "token" }],
      ["WebFetch", { url: "https://docs.example.com/hooks", prompt: "x" }],
      ["WebFetch", { url: "not a url", prompt: "x" }],
    ] as const)
      expect([tool, guard(tool, input)]).toEqual([tool, ""]);
  });

  it("denies input it cannot read", () => {
    expect(HookOutput.parse(JSON.parse(runGuard("nope", env))).hookSpecificOutput.permissionDecision).toBe("deny");
  });
});
