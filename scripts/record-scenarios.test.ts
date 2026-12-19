import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { Scenario } from "../packages/api/src/index.ts";
import { lint } from "../packages/screen/src/index.ts";
import { CARDS, recordScenarios } from "./record-scenarios.ts";

const out = mkdtempSync(join(tmpdir(), "notarobot-record-"));
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe("record-scenarios, offline", () => {
  it("writes the five scenarios, their cards and the server's facts from a fresh demo", async () => {
    const lookup = vi.fn(async (names: string[]) =>
      names.map((name) => ({ id: `npm:${name}`, kind: "package" as const, name, exists: true, holding: name === "crossenv", installScripts: false, monidUsd: 0 })),
    );
    const scenarios = await recordScenarios({ out, model: "off", lookup });
    expect(scenarios.map((s) => s.slug)).toEqual(CARDS.map((c) => c.slug));
    for (const s of scenarios) {
      const file = Scenario.parse(JSON.parse(readFileSync(join(out, "web/public/scenarios", `${s.slug}.json`), "utf8")));
      expect(lint(file.screen.program, file.facts, file.plan)).toEqual({ ok: true, choice: file.screen.choice, consequence: file.screen.consequence });
      expect(file.model).toBe("default");
      expect(JSON.stringify(file)).not.toContain(tmpdir());
    }
    const cards = JSON.parse(readFileSync(join(out, "web/public/scenarios/index.json"), "utf8"));
    expect(cards).toEqual(CARDS.map(({ slug, title, command }) => ({ slug, title, command })));
    const server = readFileSync(join(out, "server/src/scenarios.ts"), "utf8");
    for (const s of scenarios) expect(server).toContain(`"${s.slug}": ${JSON.stringify(s.facts)},`);
    // The force push is a real dry run of the demo: Maria's three commits are what it loses.
    const push = scenarios[0]!.facts;
    expect(push.analyzer).toBe("git-push");
    expect(push.sets.find((x) => x.id === "lost")?.total).toBe(3);
  }, 60_000);
});
