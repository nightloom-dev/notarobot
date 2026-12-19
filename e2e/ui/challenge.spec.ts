// AC-18 and AC-19, the phone's half, against the fake daemon; U8 (the answer mutation's arguments
// reach the toolProvider) and the waiting, queue, cancelled, expired, unpaired and offline states.
import { expect, type Page } from "@playwright/test";
import { challenge, gitPush, test, TOKEN, type FakeDaemon } from "./fixtures/fake-daemon.ts";

const TITLE = "Select all commits you are about to destroy";

async function pairAndArm(page: Page, daemon: FakeDaemon) {
  await page.addInitScript(() => {
    const w = window as unknown as { buzz: unknown[] };
    w.buzz = [];
    navigator.vibrate = (pattern) => (w.buzz.push(pattern), true);
  });
  await page.goto(`${daemon.url}/pair?t=${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Waiting for the agent" })).toBeVisible();
  await page.getByRole("button", { name: /buzz and sound/ }).click();
  await expect(page.getByText("This phone buzzes when a captcha arrives.")).toBeVisible();
}

async function openChallenge(page: Page, daemon: FakeDaemon, id = "ch1") {
  daemon.send({ event: "challenge", data: challenge(id) });
  await expect(page.getByRole("heading", { name: "Writing the screen" })).toBeVisible();
  daemon.stream(id, gitPush.program);
  await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();
  await expect(page.getByRole("group", { name: "Tiles" }).getByRole("button")).toHaveCount(9);
}

const tile = (page: Page, id: string) => page.locator(`[data-fact="${id}"]`);

test("AC-18: buzz, streamed tiles, a missed tile names Maria and lights the targets, Stop denies", async ({
  page,
  daemon,
}) => {
  await pairAndArm(page, daemon);
  await openChallenge(page, daemon);
  expect(await page.evaluate(() => (window as unknown as { buzz: unknown[] }).buzz)).toContainEqual([180, 90, 180]);

  daemon.onAnswer = () => ({ result: "retry", message: "Try again. This would delete Maria's 3 commits.", attemptsLeft: 2 });
  await tile(page, "c1").click();
  await tile(page, "c2").click();
  await expect(tile(page, "c2")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByText("Try again. This would delete Maria's 3 commits.")).toBeVisible();
  // U8: Mutation("answer", {picked: $picked}) reached the toolProvider with the tapped tiles.
  expect(daemon.answers).toEqual([{ id: "ch1", body: { picked: ["c1", "c2"] } }]);
  await expect(page.locator('[data-at-risk="true"]')).toHaveCount(3);
  await expect(page.getByRole("img", { name: "1 of 3 wrong answers" })).toBeVisible();

  daemon.onAnswer = () => ({ result: "denied", message: "Stopped.", attemptsLeft: 2 });
  await page.getByRole("button", { name: "Stop the agent" }).click();
  await expect(page.getByRole("heading", { name: "Stopped." })).toBeVisible();
  expect(daemon.answers.at(-1)).toEqual({ id: "ch1", body: { stop: true } });
});

test("AC-19: the right tiles verify and the page shows the command runs", async ({ page, daemon }) => {
  await pairAndArm(page, daemon);
  await openChallenge(page, daemon);
  daemon.onAnswer = () => ({ result: "pass", message: "Verified.", attemptsLeft: 3 });
  for (const id of ["c3", "c1", "c2"]) await tile(page, id).click();
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("heading", { name: "You read it. The command runs." })).toBeVisible();
  expect(daemon.answers).toEqual([{ id: "ch1", body: { picked: ["c3", "c1", "c2"] } }]);
});

test("queue, cancelled and expired come from the daemon's events", async ({ page, daemon }) => {
  await pairAndArm(page, daemon);
  await openChallenge(page, daemon, "a");
  daemon.send({ event: "challenge", data: challenge("b") });
  daemon.send({ event: "queue", data: { waiting: 1 } });
  await expect(page.getByText("1 more waiting")).toBeVisible();
  daemon.send({ event: "resolved", data: { id: "a", status: "cancelled" } });
  daemon.send({ event: "queue", data: { waiting: 0 } });
  // The next challenge takes the screen; its program streams in after it.
  await expect(page.getByRole("heading", { name: "Writing the screen" })).toBeVisible();
  daemon.send({ event: "resolved", data: { id: "b", status: "expired" } });
  await expect(page.getByRole("heading", { name: "Expired." })).toBeVisible();
  daemon.send({ event: "challenge", data: challenge("c") });
  daemon.send({ event: "resolved", data: { id: "c", status: "cancelled" } });
  await expect(page.getByRole("heading", { name: "The agent gave up." })).toBeVisible();
});

test("a page that wakes up reconnects and shows the challenge that arrived meanwhile", async ({ page, daemon }) => {
  await pairAndArm(page, daemon);
  const before = daemon.connections();
  daemon.drop();
  daemon.send({ event: "challenge", data: challenge("late") });
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => daemon.connections()).toBeGreaterThan(before);
  await expect(page.getByRole("heading", { name: "Writing the screen" })).toBeVisible();
});

test("without the pairing cookie the page says so; with the daemon gone it says how to start it", async ({
  page,
  daemon,
}) => {
  await page.goto(daemon.url);
  await expect(page.getByRole("heading", { name: "This browser is not paired" })).toBeVisible();
  await page.goto(`${daemon.url}/pair?t=${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Waiting for the agent" })).toBeVisible();
  await daemon.close();
  await expect(page.getByRole("heading", { name: "notarobot is not running" })).toBeVisible({ timeout: 15_000 });
});
