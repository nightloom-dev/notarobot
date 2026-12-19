import { createParser } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/git-push.json";
import { library } from "./index.ts";

describe("views library", () => {
  it("parses the canonical git-push program with no errors, root Challenge, one answer mutation", () => {
    const result = createParser(library.toJSONSchema(), "Challenge").parse(fixture.program);
    expect(result.meta.errors).toEqual([]);
    expect(result.root?.typeName).toBe("Challenge");
    expect(result.mutationStatements.map((m) => m.statementId)).toEqual(["answer"]);
  });

  it("has a renderer for every packages/screen component", () => {
    expect(Object.keys(library.components).sort()).toEqual(
      ["Challenge", "FactList", "Note", "NumberEntry", "TileGrid", "TypeBack", "WarpedNumber"],
    );
  });
});
