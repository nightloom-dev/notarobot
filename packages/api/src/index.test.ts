import { describe, expect, it } from "vitest";
import { Answer, HookVerdict, PackageCheckRequest } from "./index.ts";

describe("wire schemas", () => {
  it("accept the documented shapes and refuse others", () => {
    expect(HookVerdict.parse({ verdict: "deny", reason: "stopped" })).toEqual({ verdict: "deny", reason: "stopped" });
    expect(HookVerdict.safeParse({ verdict: "ask", reason: "" }).success).toBe(false);
    expect(Answer.safeParse({ stop: true }).success).toBe(true);
    expect(Answer.safeParse({ stop: false }).success).toBe(false);
  });

  it("package check takes 1 to 3 npm names", () => {
    expect(PackageCheckRequest.safeParse({ names: ["crossenv", "@scope/pkg"] }).success).toBe(true);
    for (const names of [[], ["a", "b", "c", "d"], ["Not A Name"], ["../etc"]]) {
      expect(PackageCheckRequest.safeParse({ names }).success).toBe(false);
    }
  });
});
