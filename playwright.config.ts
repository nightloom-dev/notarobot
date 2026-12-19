import { globSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Browsers are never downloaded from here. Chromium is PW_CHROMIUM or, without it, the newest
// build an earlier Playwright left in its cache (locally chromium-1223; CI installs its own).
// With neither, Playwright looks for its own build and stops if that is not installed.
const cache = join(homedir(), ".cache/ms-playwright");
const revision = (path: string) => Number(/chromium-(\d+)/.exec(path)?.[1]);
const newestCached = globSync("chromium-*/chrome-linux*/chrome", { cwd: cache }).sort(
  (a, b) => revision(b) - revision(a),
)[0];
const executablePath = process.env.PW_CHROMIUM || (newestCached && join(cache, newestCached));
const chromium = { browserName: "chromium" as const, launchOptions: { executablePath } };

// Specs against the dev servers (web 5283, playground server 8897); the iPhone viewport runs on
// Chromium too. Not here: e2e/hook holds vitest files (the hook process against the real daemon,
// run by `npm test`), and e2e/ui has its own config (`npx playwright test -c e2e/ui`, web/dist built
// first, its own ports 5284 and 5285).
export default defineConfig({
  testDir: "e2e",
  testIgnore: ["hook/**", "ui/**"],
  use: { baseURL: "http://127.0.0.1:5283" },
  projects: [
    { name: "pixel", use: { ...devices["Pixel 7"], ...chromium } },
    { name: "iphone", use: { ...devices["iPhone 15"], ...chromium } },
  ],
  webServer: [
    { command: "npm run dev -w server", url: "http://127.0.0.1:8897/api/health", reuseExistingServer: false },
    { command: "npm run dev -w web", url: "http://127.0.0.1:5283", reuseExistingServer: false },
  ],
});
