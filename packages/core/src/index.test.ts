import { describe, expect, it } from "vitest";
import { brief, classify, parse, plan } from "./index.ts";

// Placeholder until stream A lands the real tables: every stub names its owner.
describe("core entry", () => {
  it("exports the stubs of stream A", () => {
    const env = { port: 7787, configDir: "/home/u/.config/notarobot", home: "/home/u" };
    expect(() => parse("ls", "/")).toThrow("not implemented: A");
    expect(() => classify("ls", "/", env)).toThrow("not implemented: A");
    expect(plan).toBeTypeOf("function");
    expect(brief).toBeTypeOf("function");
  });
});
