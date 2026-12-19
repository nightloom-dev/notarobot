// The real path without the phone UI (AC-18, AC-19, AC-08 halves): the `notarobot hook` bin with
// stream A's classify → the daemon with B's git-push analyzer on the demo repo, D's default screen
// streamed by NOTAROBOT_MODEL=stub, and A's check → the bin's stdout. The test plays the phone over
// HTTP with the pairing cookie.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { makeDemo, type Demo } from "../../demo/make-demo.ts";
import { ChallengeView, LogResponse } from "../../packages/api/src/index.ts";
import { createChallenges } from "../../local/src/challenges/index.ts";
import { call, sse } from "../../local/src/daemon/fixtures/http.ts";
import { startDaemon } from "../../local/src/daemon/index.ts";

const BIN = fileURLToPath(new URL("../../local/bin/notarobot.mjs", import.meta.url));
const PUSH = "git push --force origin main";
const MARIA = "This would delete Maria's 3 commits.";

let demo: Demo;
let dir: string;
let daemon: { server: Server; port: number; token: string };
let cookie: string;

beforeAll(() => {
  demo = makeDemo({ now: new Date("2026-12-19T12:00:00Z") });
});
afterAll(() => rmSync(demo.root, { recursive: true, force: true }));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "notarobot-e2e-"));
  const settings = { timeoutMs: 300_000, maxAttempts: 3, minSolveMs: 0, model: "stub" as const, dailyScreens: 200 };
  const challenges = createChallenges({ settings, logFile: join(dir, "log.jsonl") });
  daemon = await startDaemon({ port: 0, host: "127.0.0.1", configDir: dir, challenges, webDist: dir });
  cookie = `notarobot=${daemon.token}`;
});
afterEach(async () => {
  daemon.server.closeAllConnections();
  await new Promise((done) => daemon.server.close(done));
  rmSync(dir, { recursive: true, force: true });
});

/** Runs the real bin as Claude Code would, in the demo clone. */
function hook(command: string): Promise<{ stdout: string; code: number | null }> {
  const env = { ...process.env, NOTAROBOT_PORT: String(daemon.port), NOTAROBOT_CONFIG_DIR: dir };
  const child = spawn(process.execPath, [BIN, "hook"], { env });
  child.stdin.end(
    JSON.stringify({
      session_id: "e2e",
      cwd: demo.shop,
      permission_mode: "bypassPermissions",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command },
      tool_use_id: "toolu_e2e",
    }),
  );
  return Promise.all([text(child.stdout), new Promise<number | null>((done) => child.on("close", done))]).then(
    ([stdout, code]) => ({ stdout, code }),
  );
}
const answer = (id: string, body: unknown) =>
  call(daemon.port, "POST", `/api/challenges/${id}/answer`, { headers: { cookie }, body }).then((r) => JSON.parse(r.body));

/** Waits for the challenge and its finished screen; returns it with Maria's lost commit ids. */
async function onScreen(phone: ReturnType<typeof sse>) {
  const view = ChallengeView.parse(await phone.next("challenge"));
  await phone.next("screen-done");
  const lost = view.facts.sets.find((s) => s.id === view.facts.target)!;
  return { view, lost: lost.factIds };
}

it("names Maria on a careless answer, and Stop returns the deny to Claude Code (AC-18)", async () => {
  const phone = sse(daemon.port, cookie);
  const decision = hook(PUSH);
  const { view, lost } = await onScreen(phone);
  expect(view.facts.facts.filter((f) => lost.includes(f.id)).map((f) => f.kind === "commit" && f.author)).toEqual(
    Array(3).fill("Maria Lopez"),
  );
  expect(phone.all("screen-delta").length).toBeGreaterThan(1);
  expect(await answer(view.id, { picked: lost.slice(1) })).toEqual({ result: "retry", message: `Try again. ${MARIA}`, attemptsLeft: 2 });
  await answer(view.id, { stop: true });
  expect(await decision).toEqual({
    code: 0,
    stdout: JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `I'm Not a Robot: the human stopped \`${PUSH}\`. ${MARIA} Do not retry it; ask the human what to do.`,
      },
    }),
  });
  phone.close();
});

it("allows with context once answered right (AC-19), and logs both outcomes", async () => {
  const phone = sse(daemon.port, cookie);
  const decision = hook(PUSH);
  const { view, lost } = await onScreen(phone);
  expect((await answer(view.id, { picked: lost })).result).toBe("pass");
  expect(JSON.parse((await decision).stdout).hookSpecificOutput).toEqual({
    hookEventName: "PreToolUse",
    permissionDecision: "allow",
    permissionDecisionReason: `Solved captcha. ${MARIA}`,
    additionalContext: `The human confirmed after a captcha. ${MARIA}`,
  });
  const log = LogResponse.parse(JSON.parse((await call(daemon.port, "GET", "/api/log", { headers: { cookie } })).body));
  expect(log.entries.map((e) => [e.verdict, e.kind, e.source, e.firstTry])).toEqual([["allowed", "select-all", "default", true]]);
  phone.close();
});

it("passes a force push that drops nothing, with no challenge (AC-08)", async () => {
  // Pushing origin/main's own tip to main loses no commit.
  expect(await hook("git push --force origin origin/main:main")).toEqual({ stdout: "", code: 0 });
  const log = LogResponse.parse(JSON.parse((await call(daemon.port, "GET", "/api/log", { headers: { cookie } })).body));
  expect(log.entries.map((e) => e.verdict)).toEqual(["passed"]);
});
