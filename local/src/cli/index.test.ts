import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../../bin/notarobot.mjs", import.meta.url));

// The documented PreToolUse input (SPEC 3).
const INPUT = JSON.stringify({
  session_id: "abc123",
  cwd: "/home/user/my-project",
  permission_mode: "default",
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: "npm test", description: "Run test suite" },
  tool_use_id: "toolu_01ABC123",
});

const run = (args: string[], input = "") => spawnSync(process.execPath, [BIN, ...args], { input, encoding: "utf8" });

// The hook's own bin tests live in local/src/hook (they need a fake daemon).
describe("notarobot bin", () => {
  it("other subcommands write only to stderr", () => {
    for (const sub of ["guard", "start", "hook-config", "nope"]) {
      const result = run([sub]);
      expect(result.stdout).toBe("");
      expect(result.status).not.toBe(0);
    }
  });
});
