// The bin's subcommands other than `hook` (whose bin tests live in local/src/hook, with a fake daemon).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HookOutput } from "../hook/index.ts";

const BIN = fileURLToPath(new URL("../../bin/notarobot.mjs", import.meta.url));
const run = (args: string[], input = "") => spawnSync(process.execPath, [BIN, ...args], { input, encoding: "utf8" });
const guardInput = (tool_name: string, tool_input: object) =>
  JSON.stringify({ session_id: "s", cwd: "/tmp", hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id: "t" });

describe("notarobot bin", () => {
  it("guard denies the daemon port and passes the rest, exit 0", () => {
    const fetch = run(["guard"], guardInput("WebFetch", { url: "http://192.168.1.5:7787/", prompt: "x" }));
    expect([HookOutput.parse(JSON.parse(fetch.stdout)).hookSpecificOutput.permissionDecision, fetch.status]).toEqual(["deny", 0]);
    expect(run(["guard"], guardInput("Read", { file_path: "/tmp/notes.md" }))).toMatchObject({ stdout: "", status: 0 });
  });

  it("hook-config prints the settings of SPEC 3 with both hooks", () => {
    const out = run(["hook-config"]);
    const config = JSON.parse(out.stdout);
    expect(config.hooks.PreToolUse.map((h: { matcher: string }) => h.matcher)).toEqual(["Bash", "Read|Grep|Edit|Write|WebFetch"]);
    expect(config.hooks.PreToolUse[0].hooks[0]).toMatchObject({ command: "notarobot", args: ["hook"], timeout: 600, onFailure: "block" });
  });

  it("an unknown subcommand writes only to stderr", () => {
    const result = run(["nope"]);
    expect([result.stdout, result.status]).toEqual(["", 2]);
  });
});
