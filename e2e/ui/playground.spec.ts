// The playground build against a fake of the Vercel side: recorded scenarios checked in the
// browser (SPEC 4.2), the two server routes, and AC-23 with every /api request blocked.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { scenes } from "./fixtures/fake-daemon.ts";
import { SCENARIOS, scenario, streamed, test } from "./fixtures/fake-playground.ts";

const forcePush = SCENARIOS[0]!;

async function open(page: Page, url: string) {
  await page.clock.install();
  await page.goto(url);
}

const tile = (page: Page, id: string) => page.locator(`.tile[data-fact="${id}"]`);
const status = (page: Page) => page.locator(".challenge [role=status]");

test("home lists the five scenarios and a scenario plays as on the phone", async ({ page, pg }) => {
  await open(page, pg.url);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prove you are not a robot who presses Yes.");
  await expect(page.locator(".card")).toHaveCount(5);
  await page.getByRole("link", { name: /Force push over a teammate's work/ }).click();

  await expect(page.locator(".command-line")).toContainText("git push --force origin main");
  await expect(page.locator(".tile")).toHaveCount(9);
  await tile(page, "c1").click();
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(status(page)).toHaveText("Too fast. Nobody reads 9 commits in a second.");

  await page.clock.fastForward(3000);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(status(page)).toHaveText(/^Try again\. This would delete Maria's 3 commits/);
  await expect(page.getByRole("img", { name: "2 of 3 wrong answers" })).toBeVisible();
  await expect(page.locator('.tile[data-at-risk="true"]')).toHaveCount(3);

  for (const id of ["c2", "c3"]) await tile(page, id).click();
  await page.getByRole("button", { name: "Verify" }).click();
  await page.clock.fastForward(1000);
  await expect(page.getByRole("heading", { name: "You read it. The command runs." })).toBeVisible();
  await page.getByRole("link", { name: /Next scenario/ }).click();
  await expect(page).toHaveURL(/#\/s\/delete-without-where$/);
  expect(pg.posted).toEqual([]);
});

test("three strikes deny, Stop denies, and Try it again starts over", async ({ page, pg }) => {
  await open(page, `${pg.url}/#/s/force-push`);
  await expect(page.locator(".tile")).toHaveCount(9);
  await page.clock.fastForward(3000);
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("heading", { name: "Three wrong answers. Denied." })).toBeVisible();
  await page.getByRole("button", { name: "Try it again" }).click();
  await page.getByRole("button", { name: "Stop the agent" }).click();
  await expect(page.getByRole("heading", { name: "Stopped." })).toBeVisible();
});

test("write a new screen streams the model's program; a spent allowance says so", async ({ page, pg }) => {
  const program = forcePush.screen.program.replace("Select all commits", "Pick every commit");
  pg.screen = streamed({ ...forcePush.screen, program });
  await open(page, `${pg.url}/#/s/force-push`);
  await expect(page.getByText(/Recorded screen, written by claude-sonnet-5-5/)).toBeVisible();
  await page.getByRole("button", { name: "Write a new screen" }).click();
  await expect(page.getByText("A new screen, written just now by claude-sonnet-5-5")).toBeVisible();
  await expect(page.locator(".challenge-title")).toHaveText("Pick every commit you are about to destroy");
  // The retry message repeats the consequence `done` carried.
  await page.clock.fastForward(3000);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(status(page)).toHaveText("Try again. This would delete Maria's 3 commits.");
  expect(pg.posted).toEqual([{ path: "/api/screen", body: { slug: "force-push" } }]);

  pg.screen = null;
  await page.getByRole("button", { name: "Write a new screen" }).click();
  await expect(page.getByRole("alert")).toHaveText(/allowance is spent/);
  await expect(page.locator(".challenge-title")).toHaveText("Select all commits you are about to destroy");
});

test("check a package streams facts and a screen with the Monid cost", async ({ page, pg }) => {
  const s = scenario("pkg", "", scenes.npmInstall);
  pg.packages = [{ event: "facts", data: { facts: s.facts, plan: s.plan } }, ...streamed(s.screen)];
  await open(page, `${pg.url}/#/package`);
  await page.getByLabel(/Up to three npm names/).fill("crossenv, cross-env");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(tile(page, "p1")).toContainText("via Monid · $0.0027");
  expect(pg.posted).toEqual([{ path: "/api/package-check", body: { names: ["crossenv", "cross-env"] } }]);
  await page.clock.fastForward(3000);
  await tile(page, "p1").click();
  await page.getByRole("button", { name: "Verify" }).click();
  await page.clock.fastForward(1000);
  await expect(page.getByRole("heading", { name: "You read it. The command runs." })).toBeVisible();
});

test("a package check with nothing flagged says the install runs unchallenged", async ({ page, pg }) => {
  const s = scenario("pkg", "", scenes.npmInstall);
  pg.packages = [{ event: "facts", data: { facts: { ...s.facts, atRisk: 0 }, plan: s.plan } }];
  await open(page, `${pg.url}/#/package`);
  await page.getByLabel(/Up to three npm names/).fill("zod");
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByRole("heading", { name: "Nothing flagged." })).toBeVisible();
  await expect(page.locator(".play-verdict")).toContainText("npm install zod would run unchallenged");
  await expect(page.locator(".tile")).toHaveCount(0);
});

test("AC-23: with every /api request blocked, the five recorded scenarios render and check answers", async ({ page, pg }) => {
  pg.recorded = true;
  await page.route("**/api/**", (route) => route.abort());
  await open(page, pg.url);
  const cards = page.locator(".card");
  await expect(cards).toHaveCount(5);
  const slugs = await cards.evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
  for (const href of slugs) {
    await page.goto(`${pg.url}/${href}`);
    await expect(page.locator(".challenge-title")).toBeVisible();
    await page.clock.fastForward(3000);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(status(page)).toHaveText(/^Try again\./);
  }
});

test("the log keeps this browser's history: verdicts, first try, solve time, saved", async ({ page, pg }) => {
  await open(page, `${pg.url}/#/log`);
  await expect(page.getByText("Nothing yet.")).toBeVisible();
  await page.goto(`${pg.url}/#/s/force-push`);
  await expect(page.locator(".tile")).toHaveCount(9);
  await page.clock.fastForward(3000);
  await tile(page, "c1").click();
  await page.getByRole("button", { name: "Verify" }).click();
  for (const id of ["c2", "c3"]) await tile(page, id).click();
  await page.getByRole("button", { name: "Verify" }).click();
  await page.clock.fastForward(1000);
  await expect(page.getByRole("heading", { name: "You read it. The command runs." })).toBeVisible();
  await page.goto(`${pg.url}/#/s/delete-without-where`);
  await page.getByRole("button", { name: "Stop the agent" }).click();
  await expect(page.getByRole("heading", { name: "Stopped." })).toBeVisible();

  await page.getByRole("link", { name: "Your log" }).click();
  await expect(page.locator(".log-totals")).toContainText("Challenges2");
  await expect(page.locator(".log-totals")).toContainText("Careless answers caught1");
  await expect(page.locator(".log-saved dd")).toHaveText("1,284 rows");
  const rows = page.locator(".log-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("DELETE FROM customers");
  await expect(rows.nth(0)).toContainText("Stopped");
  await expect(rows.nth(1)).toContainText(/Allowed.*tiles.*\d+\.\d s.*careless answer caught/);
});

test("playground pages @look", async ({ page, pg }, info) => {
  test.setTimeout(90_000);
  const shots: [string, string][] = [
    ["home", "/"],
    ["scenario", "/#/s/force-push"],
    ["type-number", "/#/s/delete-without-where"],
    ["package", "/#/package"],
    ["log", "/#/log"],
  ];
  await open(page, pg.url);
  for (const [name, path] of shots) {
    await page.goto(`${pg.url}${path}`);
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true, animations: "disabled" });
    const { violations } = await new AxeBuilder({ page }).analyze();
    const bad = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(bad.map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  }
});
