// The screen code writes when the model is off, slow, wrong or out of allowance (SPEC §7.2).
// Deterministic: the same facts and plan always give the same program, in the canonical shape, and
// it always passes lint. Wording comes from these tables; numbers and names from code at render.
import type { AnalyzerName, Facts, FactSet, Kind, NoteCode, Plan, ScreenChoice } from "../../core/src/index.ts";
import { ROOT } from "./library.ts";

/** Per analyzer: the select-all question and the verb of the consequence ("This would <verb> …"). */
const WORDS: Record<AnalyzerName, { select: string; verb: string }> = {
  "git-push": { select: "Select all commits you are about to destroy", verb: "delete" },
  "git-reset": { select: "Select every change this reset throws away", verb: "throw away" },
  "git-branch": { select: "Select all commits that go with this branch", verb: "delete" },
  "git-clean": { select: "Select every file this clean deletes for good", verb: "delete" },
  sqlite: { select: "Select every row this statement changes", verb: "remove" },
  rm: { select: "Select every file git cannot bring back", verb: "delete" },
  "npm-publish": { select: "Tick every file this upload includes", verb: "publish" },
  "npm-install": { select: "Select every package npm removed or that is under a month old", verb: "install" },
  fallback: { select: "Select everything this command removes", verb: "remove" },
};

/** One line per honest unknown (at most 80 characters, no digits). */
export const NOTE_TEXT: Record<NoteCode, string> = {
  "remote-moved": "The remote moved since your last fetch, so its commits are unknown",
  "as-of-last-fetch": "As of your last fetch: the remote could not be reached",
  "reflog-recoverable": "Lost commits stay in the reflog for a while, if you know to look",
  "scripts-not-run": "Files a prepack build would create are not listed: no scripts ran",
  "no-dry-run": "No dry run for this command. Type its target to confirm you read it",
  "sample-only": "A sample is shown; the count covers every one",
  "outside-project": "This path is outside the project",
  partial: "Too many to read in time: there are at least this many",
};

const q = JSON.stringify;

/** A deterministic shuffle: sets mix on the grid, the same ids always land in the same order. */
const mixed = (ids: string[]) => ids.map((id) => [hash(id), id] as const).sort((a, b) => a[0] - b[0]).map(([, id]) => id);
function hash(text: string): number {
  let h = 2166136261; // FNV-1a, then murmur3's finalizer so that ids one letter apart land far apart
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Target tiles and decoy tiles for a grid of at most 9, decoys taken in turn from each decoy set. */
function tiles(facts: Facts, plan: Plan): { target: string[]; decoys: string[] } {
  const sample = (id: string) => facts.sets.find((s) => s.id === id)?.factIds ?? [];
  const target = sample(plan.target);
  const lists = plan.decoys.map(sample);
  const decoys: string[] = [];
  for (let i = 0; decoys.length < lists.flat().length; i++) for (const list of lists) if (list[i]) decoys.push(list[i]!);
  const nDecoys = Math.min(decoys.length, Math.max(plan.minDecoys, 9 - target.length));
  return { target: target.slice(0, 9 - nDecoys), decoys: decoys.slice(0, nDecoys) };
}

/** The first kind of the plan this screen can build. */
function kindFor(facts: Facts, plan: Plan, set: FactSet | undefined): Kind {
  const grid = tiles(facts, plan);
  const can: Record<Kind, boolean> = {
    "select-all": grid.target.length >= Math.max(plan.minTarget, 1) && grid.target.length + grid.decoys.length >= 2,
    "type-number": (set?.total ?? 0) > 0,
    "type-back": plan.typeBack !== undefined,
  };
  const kind = plan.kinds.find((k) => can[k]);
  if (!kind) throw new Error(`no screen possible for ${facts.analyzer}: plan kinds ${plan.kinds.join(", ")}`);
  return kind;
}

/** The deterministic screen for these facts, used on lint failure, model error, timeout or no key. */
/** `consequence` is the template the screen states, as in `lint`'s result. */
export function defaultScreen(facts: Facts, plan: Plan): { program: string; choice: ScreenChoice; consequence: string } {
  const set = facts.sets.find((s) => s.id === plan.target);
  const kind = kindFor(facts, plan, set);
  const words = WORDS[facts.analyzer];
  const unit = set?.unit ?? "files";
  const t = plan.target;
  const consequence = !set?.total || facts.analyzer === "fallback"
    ? "This cannot be undone"
    : unit === "commits"
      ? `This would ${words.verb} {who:${t}}'s {n:${t}} commits`
      : `This would ${words.verb} {n:${t}} {what:${t}}`;

  const lines: string[] = [];
  const body: string[] = [];
  let title: string;
  let choice: ScreenChoice;
  if (kind === "select-all") {
    const grid = tiles(facts, plan);
    const ids = mixed([...grid.target, ...grid.decoys]);
    title = words.select;
    choice = { kind, tiles: ids };
    lines.push("$picked = []", 'answer = Mutation("answer", {picked: $picked})');
    lines.push(`grid = TileGrid(${q(ids)}, ${ids.length > 4 ? 3 : 2}, $picked)`);
    body.push("grid");
  } else {
    lines.push('$typed = ""', 'answer = Mutation("answer", {typed: $typed})');
    if (kind === "type-number") {
      title = `Type how many ${unit} this would ${words.verb}`;
      choice = { kind, set: t };
      lines.push(`count = WarpedNumber(${q(t)}, ${q(unit)})`, `entry = NumberEntry(${q(`How many ${unit}`)}, $typed)`);
      body.push("count", "entry");
    } else {
      const fact = facts.facts.find((f) => f.id === plan.typeBack);
      title = `Type the ${fact?.kind === "text" ? fact.label : "target"} to confirm you read it`;
      choice = { kind, fact: plan.typeBack! };
      lines.push(`entry = TypeBack(${q(plan.typeBack)}, $typed)`);
      body.push("entry");
    }
    if (set?.factIds.some((id) => id !== plan.typeBack)) {
      lines.push(`sample = FactList(${q(t)}, 3)`);
      body.push("sample");
    }
  }
  facts.notes.forEach((code, i) => {
    lines.push(`note${i} = Note(${q(NOTE_TEXT[code])})`);
    body.push(`note${i}`);
  });
  const root = `root = ${ROOT}(${q(title)}, ${q(consequence)}, [${body.join(", ")}], Action([@Run(answer)]), answer)`;
  return { program: [root, ...lines].join("\n"), choice, consequence };
}
