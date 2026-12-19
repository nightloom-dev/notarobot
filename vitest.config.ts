import { defineConfig } from "vitest/config";

// Unit tests are *.test.ts(x) next to the code. Playwright specs (e2e/, *.spec.ts) are not run here.
export default defineConfig({
  test: {
    include: ["{api,demo,local,packages,scripts,server,web}/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/.spike/**"],
  },
});
