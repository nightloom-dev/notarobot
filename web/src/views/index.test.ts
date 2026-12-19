import { createParser } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";
import { library } from "./index.ts";

// The canonical shape of SPEC 7.1.
const CANONICAL = `$picked = []
answer = Mutation("answer", {picked: $picked})
grid = TileGrid(["c3", "k1", "c1", "l2", "c2", "k2", "c4", "l1", "l3"], 3, $picked)
root = Challenge("Select all commits you are about to destroy", "This would delete {who:lost}'s {n:lost} commits", [grid], Action([@Run(answer)]), answer)
`;

describe("views library", () => {
  it("parses the canonical git-push program with no errors, root Challenge, one answer mutation", () => {
    const result = createParser(library.toJSONSchema(), "Challenge").parse(CANONICAL);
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
