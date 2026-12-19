// INV-4: an ordinary command, from spawning `notarobot hook` to its exit, p95 under 200 ms over 20
// runs. A wall-clock bound only means something when nothing else runs, so this file is skipped in
// `npm test` (parallel test files) and run alone by its own `scripts/verify` step with
// NOTAROBOT_TIMING=1. Outside CI it is also skipped while the load average is over half the cores
// (other builds on the machine); in CI it always asserts.
import { spawn } from "node:child_process";
import { availableParallelism, loadavg } from "node:os";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../../bin/notarobot.mjs", import.meta.url));
const INPUT = JSON.stringify({
  session_id: "s",
  cwd: "/tmp",
  permission_mode: "default",
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: "npm test" },
  tool_use_id: "t",
});
const alone = process.env.NOTAROBOT_TIMING === "1";
const busy = !process.env.CI && loadavg()[0]! > availableParallelism() / 2;

it.runIf(alone && !busy)("passes an ordinary command with p95 under 200 ms (INV-4)", { timeout: 60_000 }, async () => {
  const ms: number[] = [];
  for (let i = 0; i < 21; i++) {
    const start = performance.now();
    // Port 1: nothing listens, and an ordinary command never asks the daemon anyway.
    const child = spawn(process.execPath, [BIN, "hook"], { env: { ...process.env, NOTAROBOT_PORT: "1" } });
    child.stdin.end(INPUT);
    const [stdout, code] = await Promise.all([text(child.stdout), new Promise((done) => child.on("close", done))]);
    expect([stdout, code]).toEqual(["", 0]);
    if (i > 0) ms.push(performance.now() - start); // the first run fills the compile cache
  }
  ms.sort((a, b) => a - b);
  console.log(`notarobot hook, 20 runs: median ${Math.round(ms[9]!)} ms, p95 ${Math.round(ms[18]!)} ms`);
  expect(ms[18]).toBeLessThan(200);
});
