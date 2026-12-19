// AC-18, AC-19 and AC-21 end to end: Claude Code's side is the real `notarobot hook` bin in the demo clone,
// the phone is Chromium at a Pixel viewport on the live web/dist served by the real daemon. The
// screen is the default program streamed by NOTAROBOT_MODEL=stub; the minimum solve time is real.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { makeDemo, type Demo } from "../../demo/make-demo.ts";
import { createChallenges, settingsFromEnv } from "../../local/src/challenges/index.ts";
import { startDaemon } from "../../local/src/daemon/index.ts";

const BIN = fileURLToPath(new URL("../../local/bin/notarobot.mjs", import.meta.url));
const PUSH = "git push --force origin main";
const MARIA = "This would delete Maria's 3 commits.";

let demo: Demo;
let dir: string;
let daemon: { server: Server; port: number; token: string };
const lost: string[] = [];
let shownId = "";

test.beforeEach(async () => {
  demo = makeDemo({ now: new Date("2026-12-19T12:00:00Z") });
  dir = mkdtempSync(join(tmpdir(), "notarobot-phone-"));
  const challenges = createChallenges({
    settings: { ...settingsFromEnv({}), model: "stub" },
    logFile: join(dir, "log.jsonl"),
  });
  lost.length = 0;
  challenges.subscribe((e) => {
    if (e.event !== "challenge") return;
    shownId = e.data.id;
    lost.splice(0, 3, ...e.data.facts.sets.find((s) => s.id === e.data.facts.target)!.factIds);
  });
  daemon = await startDaemon({ port: 0, host: "127.0.0.1", configDir: dir, challenges });
});
test.afterEach(async () => {
  daemon.server.closeAllConnections();
  await new Promise((done) => daemon.server.close(done));
  rmSync(dir, { recursive: true, force: true });
  rmSync(demo.root, { recursive: true, force: true });
});

/** The bin as Claude Code runs it: PreToolUse JSON on stdin, the decision on stdout. */
function hook(command: string): Promise<string> {
  const env = { ...process.env, NOTAROBOT_PORT: String(daemon.port), NOTAROBOT_CONFIG_DIR: dir };
  const child = spawn(process.execPath, [BIN, "hook"], { env });
  child.stdin.end(
    JSON.stringify({
      session_id: "phone",
      cwd: demo.shop,
      permission_mode: "auto",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command },
      tool_use_id: "toolu_phone",
    }),
  );
  return text(child.stdout);
}

async function pairAndWait(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { buzz: unknown[] };
    w.buzz = [];
    navigator.vibrate = (pattern) => (w.buzz.push(pattern), true);
  });
  await page.goto(`http://127.0.0.1:${daemon.port}/pair?t=${daemon.token}`);
  await expect(page.getByRole("heading", { name: "Waiting for the agent" })).toBeVisible();
  await page.getByRole("button", { name: /buzz and sound/ }).click();
}

const tile = (page: Page, id: string) => page.locator(`[data-fact="${id}"]`);

async function captcha(page: Page) {
  await expect(page.getByRole("heading", { name: "Select all commits you are about to destroy" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Tiles" }).getByRole("button")).toHaveCount(9);
  expect(lost).toHaveLength(3);
  await page.waitForTimeout(1600); // past the 1.5 s minimum solve time
}

/** AC-18 on the phone: one tile missed, the retry names Maria, then Stop. */
async function missThenStop(page: Page) {
  const decision = hook(PUSH);
  await captcha(page);
  for (const id of lost.slice(1)) await tile(page, id).click();
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByText(`Try again. ${MARIA}`)).toBeVisible();
  await page.getByRole("button", { name: "Stop the agent" }).click();
  await expect(page.getByRole("heading", { name: "Stopped." })).toBeVisible();
  return decision;
}

/** AC-19 on the phone: the three lost commits, first try. */
async function solve(page: Page) {
  const decision = hook(PUSH);
  await captcha(page);
  for (const id of lost) await tile(page, id).click();
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("heading", { name: "You read it. The command runs." })).toBeVisible();
  return decision;
}

test("AC-18: a missed tile names Maria, Stop returns the deny to the hook", async ({ page }) => {
  await pairAndWait(page);
  const decision = missThenStop(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as { buzz: unknown[] }).buzz.length)).toBeGreaterThan(0);
  expect(JSON.parse(await decision).hookSpecificOutput).toEqual({
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: `I'm Not a Robot: the human stopped \`${PUSH}\`. ${MARIA} Do not retry it; ask the human what to do.`,
  });
});

test("AC-19: the right tiles return allow with context to the hook", async ({ page }) => {
  await pairAndWait(page);
  const decision = solve(page);
  expect(JSON.parse(await decision).hookSpecificOutput).toEqual({
    hookEventName: "PreToolUse",
    permissionDecision: "allow",
    permissionDecisionReason: `Solved captcha. ${MARIA}`,
    additionalContext: `The human confirmed after a captcha. ${MARIA}`,
  });
});

test("AC-20: an unpaired browser sees the pairing screen, a page on another site cannot answer", async ({ page }) => {
  const base = `http://127.0.0.1:${daemon.port}`;
  await page.goto(`${base}/`);
  await expect(page.getByRole("heading", { name: "This browser is not paired" })).toBeVisible();
  await pairAndWait(page);
  const decision = hook(PUSH);
  await captcha(page);
  // localhost is another site than 127.0.0.1: its Stop goes out with a foreign Origin and no cookie.
  const answers: [string, number][] = [];
  daemon.server.on("request", (req, res) => {
    if (req.url?.endsWith("/answer")) res.on("finish", () => answers.push([String(req.headers.origin), res.statusCode]));
  });
  const other = await page.context().newPage();
  await other.goto(`http://localhost:${daemon.port}/`);
  const url = `${base}/api/challenges/${encodeURIComponent(shownId)}/answer`;
  await other.evaluate(async (to) => {
    await fetch(to, { method: "POST", mode: "no-cors", credentials: "include", body: JSON.stringify({ stop: true }) });
  }, url);
  expect(answers).toEqual([[`http://localhost:${daemon.port}`, 403]]);
  for (const id of lost) await tile(page, id).click();
  await page.getByRole("button", { name: "Verify" }).click();
  expect(JSON.parse(await decision).hookSpecificOutput.permissionDecision).toBe("allow");
});

test("AC-21: after AC-18 and AC-19 the log shows both, with solve times, first tries, verdicts and saved", async ({ page }) => {
  await pairAndWait(page);
  expect(JSON.parse(await missThenStop(page)).hookSpecificOutput.permissionDecision).toBe("deny");
  expect(JSON.parse(await solve(page)).hookSpecificOutput.permissionDecision).toBe("allow");
  await page.getByRole("link", { name: "Log" }).click();
  await expect(page.getByRole("heading", { name: "What you read before it ran" })).toBeVisible();
  const total = (name: string) => page.getByRole("term").filter({ hasText: new RegExp(`^${name}$`) }).locator("+ dd");
  await expect(total("Challenges")).toHaveText("2");
  await expect(total("Careless answers caught")).toHaveText("1");
  await expect(total("Saved")).toHaveText("3 commits"); // the stopped push kept Maria's 3
  const rows = page.locator(".log-rows > li");
  await expect(rows).toHaveCount(2);
  // Newest first.
  await expect(rows.nth(0)).toContainText(PUSH);
  await expect(rows.nth(0)).toContainText(/Allowed.*tiles.*\d+\.\d s.*first try/);
  await expect(rows.nth(1)).toContainText(PUSH);
  await expect(rows.nth(1)).toContainText(/Stopped.*tiles.*\d+\.\d s.*careless answer caught/);
});
