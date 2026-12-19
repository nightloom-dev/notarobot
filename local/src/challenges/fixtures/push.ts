// Test data: the force push of the demo (Maria's 3 commits lost) and stand-ins for the pieces
// streams A, B and D write, so the store and the daemon can be tested before those land.
import type { Brief, Classified, Facts } from "../../../../packages/core/src/index.ts";
import type { Logic } from "../index.ts";

const commit = (id: string, author: string, you: boolean, subject: string) => ({
  id,
  kind: "commit" as const,
  sha: `${id}0000000000000000000000000000000000000`.slice(0, 40),
  author,
  email: `${author.split(" ")[0]!.toLowerCase()}@example.com`,
  date: "2026-12-18T10:00:00Z",
  subject,
  you,
});

export const PUSH = "git push --force origin main";

export const classified: Extract<Classified, { kind: "check" }> = {
  kind: "check",
  analyzer: "git-push",
  command: { raw: PUSH, argv: PUSH.split(" "), verb: "git", sub: "push", cwd: null, opaque: false },
  also: [],
};

export const facts: Facts = {
  analyzer: "git-push",
  command: classified.command,
  cwd: "/tmp/demo/shop",
  facts: [
    commit("l1", "Maria Lopez", false, "Fix tax rounding"),
    commit("l2", "Maria Lopez", false, "Add refunds table"),
    commit("l3", "Maria Lopez", false, "Validate coupon codes"),
    commit("k1", "Sam Doe", true, "Tidy history"),
    commit("k2", "Sam Doe", true, "Rename cart helpers"),
    commit("k3", "Sam Doe", true, "Drop old checkout"),
    commit("s1", "Dev Patel", false, "Initial shop"),
    commit("s2", "Maria Lopez", false, "Add customers"),
    commit("s3", "Dev Patel", false, "Add orders"),
  ],
  sets: [
    { id: "lost", unit: "commits", factIds: ["l1", "l2", "l3"], total: 3 },
    { id: "landing", unit: "commits", factIds: ["k1", "k2", "k3"], total: 3 },
    { id: "staying", unit: "commits", factIds: ["s1", "s2", "s3"], total: 3 },
  ],
  target: "lost",
  decoys: ["landing", "staying"],
  notes: [],
  severity: "high",
  atRisk: 3,
  ms: 40,
};

export const TILES = ["l3", "k1", "l1", "s2", "l2", "k2", "s1", "k3", "s3"];
const CONSEQUENCE = "This would delete {who:lost}'s {n:lost} commits";
export const PROGRAM = [
  "$picked = []",
  'answer = Mutation("answer", {picked: $picked})',
  `grid = TileGrid(${JSON.stringify(TILES)}, 3, $picked)`,
  'root = Challenge("Select all commits you are about to destroy", "This would delete {who:lost}\'s {n:lost} commits", [grid], Action([@Run(answer)]), answer)',
].join("\n");

/** Minimal stand-ins: the real ones are tested by their own streams. */
export const standIns = (analyzed: Facts = facts): Logic => ({
  analyze: async () => analyzed,
  plan: (f) => ({ kinds: ["select-all"], target: f.target, decoys: f.decoys, minTarget: 3, minDecoys: 2 }),
  defaultScreen: () => ({ program: PROGRAM, choice: { kind: "select-all", tiles: TILES }, consequence: CONSEQUENCE }),
  answerKey: (f, p, choice) => ({
    kind: "select-all",
    ids: choice.kind === "select-all" ? choice.tiles.filter((t) => f.sets.find((s) => s.id === p.target)!.factIds.includes(t)) : [],
  }),
  check: (key, answer, elapsedMs, minMs) => {
    const picked = "picked" in answer ? answer.picked : [];
    const ids = key.kind === "select-all" ? key.ids : [];
    const missed = ids.filter((id) => !picked.includes(id));
    const extra = picked.filter((id) => !ids.includes(id));
    if (elapsedMs < minMs) return { ok: false, why: "too-fast", missed, extra };
    if (missed.length > 0 || extra.length > 0) return { ok: false, why: missed.length ? "missed" : "extra", missed, extra };
    return { ok: true };
  },
  fill: (template, f) =>
    template.replace(/\{(n|who|what):([\w-]+)\}/g, (_, kind: string, id: string) => {
      const set = f.sets.find((s) => s.id === id)!;
      if (kind === "n") return String(set.total);
      if (kind === "what") return set.unit;
      const names = f.facts.filter((x) => x.kind === "commit" && set.factIds.includes(x.id)).map((x) => x.kind === "commit" && x.author.split(" ")[0]);
      return [...new Set(names)].join(" and ");
    }),
  brief: () => ({}) as Brief,
  promptFor: () => ({ system: "", user: "" }),
  /** A "model" that streams the canonical program in three pieces. */
  streamScreen: async (_prompt, onDelta) => {
    for (let i = 0; i < PROGRAM.length; i += 100) onDelta(PROGRAM.slice(i, i + 100));
    return PROGRAM;
  },
  lint: (program) =>
    program === PROGRAM ? { ok: true, choice: { kind: "select-all", tiles: TILES }, consequence: CONSEQUENCE } : { ok: false, errors: ["not canonical"] },
});

/** The right answer and a careless one (one of Maria's commits left out). */
export const RIGHT = { picked: ["l1", "l2", "l3"] };
export const CARELESS = { picked: ["l1", "l3"] };
