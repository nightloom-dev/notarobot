// The daemon over real HTTP on 127.0.0.1 with stand-ins for A, B and D: token, pairing, the guards
// of AC-20, static files, and the hook round trip of AC-18 and AC-19 without the phone UI.
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AnswerResult, ApiError, ChallengeView } from "../../../packages/api/src/index.ts";
import { CARELESS, classified, PROGRAM, PUSH, RIGHT, standIns } from "../challenges/fixtures/push.ts";
import { createChallenges } from "../challenges/index.ts";
import { HookOutput, runHook } from "../hook/index.ts";
import { call, sse } from "./fixtures/http.ts";
import { readToken, startDaemon } from "./index.ts";

let dir: string;
let daemon: { server: Server; port: number; token: string };
let cookie: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "notarobot-daemon-"));
  const webDist = join(dir, "dist");
  mkdirSync(join(webDist, "assets"), { recursive: true });
  writeFileSync(join(webDist, "index.html"), "<!doctype html><title>app</title>");
  writeFileSync(join(webDist, "assets", "app.js"), "console.log(1)");
  const settings = { timeoutMs: 300_000, maxAttempts: 3, minSolveMs: 0, model: "stub" as const, dailyScreens: 200 };
  const challenges = createChallenges({ settings, logFile: join(dir, "log.jsonl"), logic: standIns() });
  daemon = await startDaemon({ port: 0, host: "127.0.0.1", configDir: join(dir, "config"), challenges, webDist });
  cookie = `notarobot=${daemon.token}`;
});

afterEach(async () => {
  daemon.server.closeAllConnections();
  await new Promise((done) => daemon.server.close(done));
});

const get = (path: string, headers: Record<string, string> = {}) => call(daemon.port, "GET", path, { headers });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(daemon.port, "POST", path, { headers: { "content-type": "application/json", ...headers }, body });
const code = (body: string) => ApiError.parse(JSON.parse(body)).error.code;

/** The hook process's logic in process, against this daemon. */
const hook = (command = PUSH) =>
  runHook(
    JSON.stringify({
      session_id: "s1",
      cwd: "/tmp/demo/shop",
      permission_mode: "default",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command },
      tool_use_id: "toolu_1",
    }),
    { port: daemon.port, configDir: join(dir, "config"), home: dir },
    { classify: () => classified, timeoutMs: 60_000 },
  ).then((out) => HookOutput.parse(JSON.parse(out)).hookSpecificOutput);

describe("pairing", () => {
  it("keeps the token in a 0600 file and reuses it", () => {
    const file = join(dir, "config", "token");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(daemon.token).toMatch(/^[\w-]{43}$/);
    expect(readToken(join(dir, "config"))).toBe(daemon.token);
  });

  it("sets an HttpOnly, SameSite=Strict cookie for the right token only", async () => {
    const ok = await get(`/pair?t=${daemon.token}`);
    expect(ok.status).toBe(302);
    expect(ok.headers.location).toBe("/");
    expect(ok.headers["set-cookie"]?.[0]).toMatch(new RegExp(`^${cookie}; HttpOnly; SameSite=Strict; Path=/`));
    const wrong = await get("/pair?t=nope");
    expect([wrong.status, code(wrong.body)]).toEqual([401, "unpaired"]);
  });
});

describe("guards (AC-20)", () => {
  it("answers 401 to API calls without the cookie", async () => {
    for (const reply of [await get("/api/events"), await get("/api/log"), await post("/api/challenges/x/answer", RIGHT)])
      expect([reply.status, code(reply.body)]).toEqual([401, "unpaired"]);
    expect((await get("/api/log", { cookie: "notarobot=wrong" })).status).toBe(401);
    expect((await get("/api/log", { cookie })).status).toBe(200);
  });

  it("answers 403 to /hook/* from any address but 127.0.0.1", async () => {
    const reply = await call(daemon.port, "POST", "/hook/challenge", { body: {}, localAddress: "127.0.0.2" });
    expect([reply.status, code(reply.body)]).toEqual([403, "forbidden-origin"]);
    expect((await post("/hook/challenge", {})).status).toBe(400);
  });

  it("answers 403 to a POST with a foreign Origin, and to an unknown Host", async () => {
    const foreign = await post("/api/challenges/x/answer", RIGHT, { cookie, origin: "http://evil.example.com" });
    expect([foreign.status, code(foreign.body)]).toEqual([403, "forbidden-origin"]);
    const same = await post("/api/challenges/x/answer", RIGHT, { cookie, origin: `http://127.0.0.1:${daemon.port}` });
    expect(same.status).toBe(404);
    expect((await get("/", { host: `rebound.example.com:${daemon.port}` })).status).toBe(403);
  });
});

describe("static web/dist", () => {
  it("serves files, falls back to index.html, and stays inside the folder", async () => {
    expect((await get("/")).body).toContain("<title>app</title>");
    const js = await get("/assets/app.js");
    expect([js.status, js.headers["content-type"]]).toEqual([200, "text/javascript; charset=utf-8"]);
    expect((await get("/challenge/123")).body).toContain("<title>app</title>");
    for (const path of ["/../config/token", "/%2e%2e/config/token", "/..%2fconfig%2ftoken"])
      expect((await get(path)).body).not.toContain(daemon.token);
  });
});

describe("hook round trip (AC-18, AC-19 without the phone UI)", () => {
  it("streams the challenge, names Maria on a miss, and Stop denies the hook", async () => {
    const phone = sse(daemon.port, cookie);
    const decision = hook();
    const view = ChallengeView.parse(await phone.next("challenge"));
    expect([view.command, view.analyzer, view.screen.done, view.attemptsLeft]).toEqual([PUSH, "git-push", false, 3]);
    expect(await phone.next("screen-done")).toEqual({ id: view.id, source: "default" });
    expect(phone.all("screen-delta").map((d) => d.text).join("")).toBe(PROGRAM); // stub: the program in chunks
    const miss = AnswerResult.parse(JSON.parse((await post(`/api/challenges/${view.id}/answer`, CARELESS, { cookie })).body));
    expect(miss).toEqual({ result: "retry", message: "Try again. This would delete Maria's 3 commits.", attemptsLeft: 2 });
    await post(`/api/challenges/${view.id}/answer`, { stop: true }, { cookie });
    expect(await decision).toEqual({
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: `I'm Not a Robot: the human stopped \`${PUSH}\`. This would delete Maria's 3 commits. Do not retry it; ask the human what to do.`,
    });
    expect(await phone.next("resolved")).toEqual({ id: view.id, status: "denied" });
    phone.close();
  });

  it("allows with context for Claude on the right answer", async () => {
    const phone = sse(daemon.port, cookie);
    const decision = hook();
    const { id } = await phone.next("challenge");
    await phone.next("screen-done");
    await post(`/api/challenges/${id}/answer`, RIGHT, { cookie });
    expect(await decision).toEqual({
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      permissionDecisionReason: "Solved captcha. This would delete Maria's 3 commits.",
      additionalContext: "The human confirmed after a captcha. This would delete Maria's 3 commits.",
    });
    phone.close();
  });

  it("cancels the challenge when the hook process goes away", async () => {
    const phone = sse(daemon.port, cookie);
    const held = request({ host: "127.0.0.1", port: daemon.port, method: "POST", path: "/hook/challenge" });
    held.on("error", () => {});
    held.end(JSON.stringify({ sessionId: "s", toolUseId: "t", cwd: "/tmp", command: PUSH, classified }));
    const { id } = await phone.next("challenge");
    held.destroy(); // what the socket does when Claude Code kills the hook process
    expect(await phone.next("resolved")).toEqual({ id, status: "cancelled" });
    phone.close();
  });
});
