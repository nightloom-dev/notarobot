// The live log (AC-21, UI part): GET /api/log drawn by the log screen, from the top bar link.
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { challenge, gitPush, test, TOKEN } from "./fixtures/fake-daemon.ts";

test("the log shows each challenge, solve times, first-try flags, verdicts and the saved counter @look", async ({ page, daemon }, info) => {
  const at = "2026-12-19T15:04:00.000Z";
  daemon.log = {
    entries: [
      { id: "ch2", at, command: "git push --force origin main", analyzer: "git-push", kind: "select-all", source: "model", solveMs: 6100, firstTry: true, verdict: "allowed", saved: null },
      { id: "ch1", at, command: "git push --force origin main", analyzer: "git-push", kind: "select-all", source: "model", solveMs: 9400, firstTry: false, verdict: "denied", saved: { unit: "commits", total: 3 } },
      { id: "p1", at, command: "git status", analyzer: "git-push", kind: null, source: null, solveMs: null, firstTry: true, verdict: "passed", saved: null },
    ],
    totals: { challenges: 2, caught: 1, saved: { commits: 3, rows: 1284, files: 1 } },
  };
  await page.goto(`${daemon.url}/pair?t=${TOKEN}`);
  await page.getByRole("link", { name: "Log" }).click();
  await expect(page.getByRole("heading", { name: "What you read before it ran" })).toBeVisible();
  await expect(page.locator(".log-saved dd")).toHaveText("3 commits, 1,284 rows, 1 file");
  const rows = page.locator(".log-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText(/Allowed.*6\.1 s.*first try/);
  await expect(rows.nth(1)).toContainText(/Stopped.*9\.4 s.*careless answer caught/);
  await expect(rows.nth(2)).toContainText("Passed in silence");

  await page.screenshot({ path: info.outputPath("log.png"), fullPage: true, animations: "disabled" });
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);

  // A challenge that arrives while the log is open takes the screen.
  daemon.send({ event: "challenge", data: challenge("ch3", { screen: { text: gitPush.program, done: true, source: "model" } }) });
  await expect(page.locator(".challenge-title")).toHaveText("Select all commits you are about to destroy");
});
