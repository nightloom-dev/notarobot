// @look: screenshots of every live state at the project's width, for checking by eye
// (test-results/), and an axe scan of each (AC-26: no serious or critical violations).
// The screenshot finishes CSS animations first: the card fades in (arrive, 220 ms), and a scan
// mid-fade measures half-transparent text, not what the human reads.
// Run: npx playwright test -c e2e/ui --grep @look
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { challenge, gitPush, scenes, screenFor, test, TOKEN } from "./fixtures/fake-daemon.ts";

test("live states @look", async ({ page, daemon }, info) => {
  test.setTimeout(90_000);
  const shot = async (name: string) => {
    await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: "disabled" });
    const { violations } = await new AxeBuilder({ page }).analyze();
    const bad = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  };
  await page.goto(daemon.url);
  await expect(page.getByRole("heading", { name: "This browser is not paired" })).toBeVisible();
  await shot("1-unpaired");
  await page.goto(`${daemon.url}/pair?t=${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Waiting for the agent" })).toBeVisible();
  await shot("2-waiting");
  daemon.send({ event: "challenge", data: challenge("a") });
  daemon.send({ event: "queue", data: { waiting: 2 } });
  await expect(page.getByRole("heading", { name: "Writing the screen" })).toBeVisible();
  await shot("3-writing");
  daemon.stream("a", gitPush.program);
  await expect(page.getByRole("group", { name: "Tiles" }).getByRole("button")).toHaveCount(9);
  await shot("4-challenge");
  daemon.onAnswer = () => ({ result: "retry", message: "Try again. This would delete Maria's 3 commits.", attemptsLeft: 2 });
  await page.locator('[data-fact="c1"]').click();
  await page.locator('[data-fact="l2"]').click();
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByText("Try again.")).toBeVisible();
  await page.waitForTimeout(400);
  await shot("5-retry");
  daemon.onAnswer = () => ({ result: "denied", message: "Stopped.", attemptsLeft: 2 });
  await page.getByRole("button", { name: "Stop the agent" }).click();
  await expect(page.getByRole("heading", { name: "Stopped." })).toBeVisible();
  await shot("6-denied");
  await daemon.close();
  await expect(page.getByRole("heading", { name: "notarobot is not running" })).toBeVisible({ timeout: 15_000 });
  await shot("7-offline");
});

test("typed kinds and tile kinds @look", async ({ page, daemon }, info) => {
  test.setTimeout(90_000);
  await page.goto(`${daemon.url}/pair?t=${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Waiting for the agent" })).toBeVisible();
  for (const [name, facts] of Object.entries(scenes)) {
    daemon.send({ event: "challenge", data: challenge(name, { facts, screen: { text: screenFor(facts), done: true, source: "default" } }) });
    await expect(page.locator(".challenge-title")).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: "disabled" });
    const { violations } = await new AxeBuilder({ page }).analyze();
    const bad = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
    daemon.send({ event: "resolved", data: { id: name, status: "denied" } });
    await expect(page.getByRole("heading", { name: "Stopped." })).toBeVisible();
  }
});
