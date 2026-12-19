// AC-03, AC-04, INV-3, INV-4, INV-7: the hook against a fake daemon, in process (classify stand-in)
// and as the real bin (stream A's classify).
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { availableParallelism, loadavg } from "node:os";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HookRequest } from "../../../packages/api/src/index.ts";
import type { Classified } from "../../../packages/core/src/index.ts";
import { DAEMON_WAIT_MS, HookOutput, NOT_RUNNING, noAnswer, runHook, TAMPER, UNREADABLE } from "./index.ts";

const PUSH = "git push --force origin main";
const input = (command: string, extra: object = {}) =>
  JSON.stringify({
    session_id: "abc123",
    transcript_path: "/home/user/.claude/projects/x/transcript.jsonl",
    cwd: "/home/user/my-project",
    permission_mode: "bypassPermissions",
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command, description: "Push", timeout: 120000, run_in_background: false },
    tool_use_id: "toolu_01ABC123",
    ...extra,
  });

// Stand-in for stream A's classify: only the shapes the hook branches on.
const standIn = (text: string): Classified => {
  if (text.includes(".config/notarobot")) return { kind: "tamper", why: "config dir" };
  if (!text.startsWith(PUSH)) return { kind: "pass" };
  const command = { raw: text, argv: text.split(" "), verb: "git", sub: "push", cwd: null, opaque: false };
  return { kind: "check", analyzer: "git-push", command, also: [] };
};

/** Parses hook stdout: "" or exactly one object of the documented shape (INV-7). */
const decision = (stdout: string) => (stdout === "" ? null : HookOutput.parse(JSON.parse(stdout)).hookSpecificOutput);
const denied = (reason: string) =>
  `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":${JSON.stringify(reason)}}}`;

type Handler = (body: unknown, res: ServerResponse) => void;
let server: Server | undefined;
const bodies: unknown[] = [];

/** A daemon that records each request body and answers with `handler`. */
async function fakeDaemon(handler: Handler): Promise<number> {
  server = createServer(async (req: IncomingMessage, res) => {
    expect(`${req.method} ${req.url}`).toBe("POST /hook/challenge");
    const body = JSON.parse(await text(req));
    bodies.push(body);
    handler(body, res);
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
}
const reply = (verdict: object, status = 200): Handler => (_, res) => res.writeHead(status).end(JSON.stringify(verdict));

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const port = await fakeDaemon(() => {});
  await stop();
  return port;
}

const envFor = (port: number) => ({ port, configDir: "/home/user/.config/notarobot", home: "/home/user" });
const hook = (stdin: string, port: number, timeoutMs = DAEMON_WAIT_MS) =>
  runHook(stdin, envFor(port), { classify: standIn, timeoutMs });

async function stop() {
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done(null)));
  server = undefined;
}

afterEach(async () => {
  vi.useRealTimers();
  bodies.length = 0;
  await stop();
});

describe("runHook (AC-03, AC-04)", () => {
  it("prints nothing and calls no daemon for an ordinary command", async () => {
    const port = await fakeDaemon(reply({ verdict: "deny", reason: "x" }));
    expect(await hook(input("ls -la"), port)).toBe("");
    expect(bodies).toEqual([]);
  });

  it("denies tampering at once, without the daemon", async () => {
    const port = await fakeDaemon(reply({ verdict: "allow", reason: "x" }));
    expect(await hook(input("cat ~/.config/notarobot/token"), port)).toBe(denied(TAMPER));
    expect(bodies).toEqual([]);
  });

  it("sends the request to the daemon and prints its deny exactly", async () => {
    const reason =
      "I'm Not a Robot: the human stopped `git push --force origin main`. It would drop 3 commits by Maria Lopez on origin/main. Do not retry it; ask the human what to do.";
    const port = await fakeDaemon(reply({ verdict: "deny", reason }));
    const stdout = await hook(input(PUSH, { agent_id: "agent-7" }), port);
    expect(stdout).toBe(denied(reason));
    expect(decision(stdout)?.permissionDecision).toBe("deny");
    expect(HookRequest.parse(bodies[0])).toEqual({
      sessionId: "abc123",
      toolUseId: "toolu_01ABC123",
      agentId: "agent-7",
      cwd: "/home/user/my-project",
      command: PUSH,
      classified: standIn(PUSH),
    });
  });

  it("prints allow with the context for Claude", async () => {
    const reason = "Solved captcha: drops 3 commits by Maria Lopez on origin/main";
    const context = "The human confirmed after a captcha: this push drops 3 commits by Maria Lopez.";
    const port = await fakeDaemon(reply({ verdict: "allow", reason, context }));
    expect(await hook(input(PUSH), port)).toBe(
      `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","permissionDecisionReason":${JSON.stringify(reason)},"additionalContext":${JSON.stringify(context)}}}`,
    );
  });

  it("prints nothing when the daemon finds nothing at risk, or only context", async () => {
    let port = await fakeDaemon(reply({ verdict: "pass", reason: "nothing at risk" }));
    expect(await hook(input(PUSH), port)).toBe("");
    await stop();
    port = await fakeDaemon(reply({ verdict: "pass", reason: "", context: "npm has no package named x." }));
    expect(decision(await hook(input(PUSH), port))).toEqual({
      hookEventName: "PreToolUse",
      additionalContext: "npm has no package named x.",
    });
  });

  it("fails closed when the daemon is not running", async () => {
    expect(await hook(input(PUSH), await closedPort())).toBe(denied(NOT_RUNNING));
  });

  it("fails closed on a 500 and on an answer that is not a verdict", async () => {
    let port = await fakeDaemon(reply({ error: { code: "upstream", message: "x" } }, 500));
    expect(await hook(input(PUSH), port)).toBe(denied(noAnswer("HTTP 500")));
    await stop();
    port = await fakeDaemon(reply({ verdict: "maybe" }));
    expect(await hook(input(PUSH), port)).toBe(denied(noAnswer("not a verdict")));
  });

  it("fails closed when the daemon hangs past the timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let arrived!: () => void;
    const port = await fakeDaemon(() => arrived());
    const waiting = new Promise<void>((done) => (arrived = done));
    const stdout = hook(input(PUSH), port);
    await waiting;
    vi.advanceTimersByTime(DAEMON_WAIT_MS - 1);
    const pending = Symbol("pending");
    expect(await Promise.race([stdout, new Promise((done) => setImmediate(done, pending))])).toBe(pending);
    vi.advanceTimersByTime(1);
    expect(await stdout).toBe(denied(noAnswer("timed out")));
  });

  it("denies input it cannot read, and a classify that throws", async () => {
    const port = await closedPort();
    for (const bad of ["", "not json", input(PUSH, { hook_event_name: "PostToolUse" }), input(PUSH, { tool_name: "Read" })])
      expect(await hook(bad, port)).toBe(denied(UNREADABLE));
    const broken = await runHook(input("ls"), envFor(port), {
      classify: () => {
        throw new Error("boom");
      },
      timeoutMs: 1,
    });
    expect(decision(broken)?.permissionDecisionReason).toContain("boom");
  });
});

// The real bin with stream A's classify.
const BIN = fileURLToPath(new URL("../../bin/notarobot.mjs", import.meta.url));

/** Spawns `notarobot hook` (async, so the in-process fake daemon can answer). */
function bin(stdin: string, port: number): Promise<{ stdout: string; code: number | null }> {
  const child = spawn(process.execPath, [BIN, "hook"], { env: { ...process.env, NOTAROBOT_PORT: String(port) } });
  child.stdin.end(stdin);
  return Promise.all([text(child.stdout), new Promise<number | null>((done) => child.on("close", done))]).then(
    ([stdout, code]) => ({ stdout, code }),
  );
}

describe("notarobot hook, the bin (AC-03, AC-04, AC-05 Bash part)", () => {
  it("prints nothing for ls and exits 0", async () => {
    expect(await bin(input("ls"), await closedPort())).toEqual({ stdout: "", code: 0 });
  });

  it("prints the daemon's deny for a force push", async () => {
    const port = await fakeDaemon(reply({ verdict: "deny", reason: "stopped" }));
    expect(await bin(input(PUSH), port)).toEqual({ stdout: denied("stopped"), code: 0 });
  });

  it("fails closed with the daemon stopped", async () => {
    expect(await bin(input(PUSH), await closedPort())).toEqual({ stdout: denied(NOT_RUNNING), code: 0 });
  });

  it("denies tampering without asking the daemon", async () => {
    const port = await fakeDaemon(reply({ verdict: "allow", reason: "x" }));
    for (const command of [`curl 127.0.0.1:${port}/api/log`, "cat ~/.config/notarobot/token", "notarobot start"])
      expect(await bin(input(command), port)).toEqual({ stdout: denied(TAMPER), code: 0 });
    expect(bodies).toEqual([]);
  });

  // INV-4: p95 under 200 ms from spawn to exit for an ordinary command. A wall-clock bound means
  // nothing on a busy machine (other builds, parallel test files), so it is checked only while the
  // load average is under half the cores, and retried once.
  const busy = loadavg()[0]! > availableParallelism() / 2;
  it.skipIf(busy)("passes an ordinary command fast", { retry: 1, timeout: 30_000 }, async () => {
    const port = await closedPort();
    const ms: number[] = [];
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      expect((await bin(input("npm test"), port)).stdout).toBe("");
      ms.push(performance.now() - start);
    }
    expect(ms.sort((a, b) => a - b)[18]).toBeLessThan(200);
  });
});
