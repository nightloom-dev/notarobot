import { defineConfig } from "vitest/config";

// Unit tests are *.test.ts(x) next to the code, plus e2e/hook (the hook process against the real
// daemon, no page). Playwright specs (*.spec.ts in e2e/) are not run here.
export default defineConfig({
  test: {
    include: ["{api,demo,local,packages,scripts,server,web}/**/*.test.{ts,tsx}", "e2e/hook/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/.spike/**"],
  },
});
