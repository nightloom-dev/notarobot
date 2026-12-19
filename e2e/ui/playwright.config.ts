import { globSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Stream E's UI checks against the fake daemon (fixtures/fake-daemon.ts), without the root config's web
// servers: each worker serves web/dist itself on 5284 + its index (5284, 5285). Build first:
// `npm run build -w web && npx playwright test -c e2e/ui`.
const cache = join(homedir(), ".cache/ms-playwright");
const revision = (path: string) => Number(/chromium-(\d+)/.exec(path)?.[1]);
const newestCached = globSync("chromium-*/chrome-linux*/chrome", { cwd: cache }).sort(
  (a, b) => revision(b) - revision(a),
)[0];
const executablePath = process.env.PW_CHROMIUM || (newestCached && join(cache, newestCached));
const chromium = { browserName: "chromium" as const, launchOptions: { executablePath } };

export default defineConfig({
  testDir: ".",
  workers: 2,
  projects: [
    {
      name: "phone",
      use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, ...chromium },
    },
    { name: "tablet", use: { viewport: { width: 768, height: 1024 }, ...chromium }, grep: /@look/ },
    { name: "desktop", use: { viewport: { width: 1440, height: 900 }, ...chromium }, grep: /@look/ },
  ],
});
