// Stream D's default screens for every kind render with our views: type-number (DELETE without
// WHERE), type-back with a note (AC-07, remote moved), file tiles (npm publish), package tiles with
// the Monid cost (npm install). Answers reach the daemon as `{ typed }` or `{ picked }`.
import { expect } from "@playwright/test";
import { challenge, scenes, screenFor, test, TOKEN } from "./fixtures/fake-daemon.ts";

test.beforeEach(async ({ page, daemon }) => {
  await page.goto(`${daemon.url}/pair?t=${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Waiting for the agent" })).toBeVisible();
});

test("type-number: the warped total, typed with a separator, Enter verifies", async ({ page, daemon }) => {
  const facts = scenes.sqlite;
  daemon.send({ event: "challenge", data: challenge("q", { facts, screen: { text: screenFor(facts), done: true, source: "default" } }) });
  await expect(page.getByRole("img", { name: "1,284 rows" })).toBeVisible();
  await expect(page.getByText("9 of 1,284 rows").or(page.getByText("3 of 1,284 rows"))).toBeVisible();
  await page.getByRole("textbox").fill("1,284");
  await page.getByRole("textbox").press("Enter");
  await expect.poll(() => daemon.answers).toEqual([{ id: "q", body: { typed: "1,284" } }]);
});

test("type-back: remote moved, the branch to type and the note", async ({ page, daemon }) => {
  const facts = scenes.remoteMoved;
  daemon.send({ event: "challenge", data: challenge("t", { facts, screen: { text: screenFor(facts), done: true, source: "default" } }) });
  await expect(page.getByRole("img", { name: "branch: main" })).toBeVisible();
  await expect(page.getByText(/remote moved since your last fetch/i).first()).toBeVisible();
  await page.getByLabel("Type the branch exactly").fill("main");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect.poll(() => daemon.answers).toEqual([{ id: "t", body: { typed: "main" } }]);
});

test("file and package tiles: the secret badge and the Monid cost", async ({ page, daemon }) => {
  for (const [id, facts] of [["pub", scenes.npmPublish], ["ins", scenes.npmInstall]] as const) {
    daemon.send({ event: "challenge", data: challenge(id, { facts, screen: { text: screenFor(facts), done: true, source: "default" } }) });
    await expect(page.locator(`[data-kind="${id === "pub" ? "file" : "package"}"]`).first()).toBeVisible();
    if (id === "pub") await expect(page.locator('[data-fact="u4"]')).toContainText("secret");
    else await expect(page.locator('[data-fact="p1"]')).toContainText("via Monid · $0.0027");
    daemon.send({ event: "resolved", data: { id, status: "denied" } });
    await expect(page.getByRole("heading", { name: "Stopped." })).toBeVisible();
  }
});
