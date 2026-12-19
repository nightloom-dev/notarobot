import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

// Tests never touch $HOME: the daemon's config dir (the package cache, the log) is a fresh temp dir for
// the whole run, inherited by every worker and every process a test starts.
const configDir = mkdtempSync(join(tmpdir(), "notarobot-test-config-"));
process.on("exit", () => rmSync(configDir, { recursive: true, force: true }));

// Unit tests are *.test.ts(x) next to the code, plus e2e/hook (the hook process against the real
// daemon, no page). Playwright specs (*.spec.ts in e2e/) are not run here.
export default defineConfig({
  test: {
    include: ["{api,demo,local,packages,scripts,server,web}/**/*.test.{ts,tsx}", "e2e/hook/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/.spike/**"],
    env: { NOTAROBOT_CONFIG_DIR: configDir },
  },
});
