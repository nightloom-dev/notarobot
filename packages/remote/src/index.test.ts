import { describe, expect, it } from "vitest";
import { lookupPackages } from "./index.ts";

// Placeholder until stream D lands the real client: no network call is made here.
describe("remote entry", () => {
  it("exports the stubs of stream D", async () => {
    const signal = new AbortController().signal;
    await expect(lookupPackages(["crossenv"], { maxCostUsd: 0.01, signal })).rejects.toThrow("not implemented: D");
  });
});
