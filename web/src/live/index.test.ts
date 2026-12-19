import { describe, expect, it } from "vitest";
import { connectDaemon, playground } from "./index.ts";

// Placeholder until stream E lands the clients.
describe("live entry", () => {
  it("exports the stubs of stream E", () => {
    expect(() => connectDaemon()).toThrow("not implemented: E");
    expect(() => playground()).toThrow("not implemented: E");
  });
});
