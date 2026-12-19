import { describe, expect, it } from "vitest";
import { components, ROOT, TOOLS } from "./index.ts";

describe("screen library", () => {
  it("has the seven components of SPEC 7.1, root first", () => {
    expect(components.map((c) => c.name)).toEqual([
      "Challenge",
      "TileGrid",
      "WarpedNumber",
      "NumberEntry",
      "TypeBack",
      "FactList",
      "Note",
    ]);
    expect(components[0]?.name).toBe(ROOT);
  });

  it("orders Challenge props as the positional arguments of the canonical program", () => {
    expect(Object.keys(components[0]!.props.shape)).toEqual(["title", "consequence", "body", "submit", "result"]);
    expect(TOOLS).toEqual({ answer: "answer", log: "log" });
  });
});
