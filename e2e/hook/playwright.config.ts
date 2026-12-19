import { globSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Stream C's phone checks against the real daemon (AC-18, AC-19): the notarobot hook bin, the daemon
// on an OS-assigned 127.0.0.1 port, B's analyzer on the demo repo, the live web/dist. Build first:
// `npm run build -w web && npx playwright test -c e2e/hook`. The *.test.ts files here run under vitest.
const cache = join(homedir(), ".cache/ms-playwright");
const revision = (path: string) => Number(/chromium-(\d+)/.exec(path)?.[1]);
const newestCached = globSync("chromium-*/chrome-linux*/chrome", { cwd: cache }).sort(
  (a, b) => revision(b) - revision(a),
)[0];
const executablePath = process.env.PW_CHROMIUM || (newestCached && join(cache, newestCached));

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  workers: 1,
  projects: [
    {
      name: "phone",
      use: { ...devices["Pixel 7"], browserName: "chromium", launchOptions: { executablePath } },
    },
  ],
});
