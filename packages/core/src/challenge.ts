// The challenge: what kinds are allowed, what the screen picked, the answer key, the human's
// answer and its check, and the redacted brief the model sees (SPEC §7.2, §2 "What the model sees").
// Written by stream A; used by challenges (C), screen (D) and the web live client (E).
import type { AnalyzerName, Command } from "./command.ts";
import type { FactSet, NoteCode } from "./facts.ts";

export type Kind = "select-all" | "type-number" | "type-back";

/** What code allows the screen to ask, built from the facts by `plan`. */
export type Plan = {
  /** Allowed kinds, best first. */
  kinds: Kind[];
  /** Target set id (copied from `Facts.target`). */
  target: string;
  /** Decoy set ids. */
  decoys: string[];
  /** Least target tiles a tile screen must show: `min(|target|, 3)`. */
  minTarget: number;
  /** Least decoy tiles a tile screen must show: `min(|decoys|, 2)`. */
  minDecoys: number;
  /** Text fact id for type-back, when allowed. */
  typeBack?: string;
};

/** What a linted screen asks, read from the program by `lint` (never written by the model as an answer). */
export type ScreenChoice =
  | { kind: "select-all"; tiles: string[] }
  | { kind: "type-number"; set: string }
  | { kind: "type-back"; fact: string };

/** The correct answer, computed by code from facts, plan and choice (INV-2). */
export type AnswerKey =
  | { kind: "select-all"; ids: string[] }
  | { kind: "type-number"; value: number }
  | { kind: "type-back"; text: string };

/** What the phone sends: picked tile ids, typed text, or Stop. */
export type Answer = { picked: string[] } | { typed: string } | { stop: true };

/**
 * The verdict on one answer. `too-fast`: under the minimum solve time. `missed` / `extra`: tile ids
 * left out or picked wrongly. `number` / `text`: a typed answer that does not match.
 * Strikes are counted by the caller (C), not here.
 */
export type Check =
  | { ok: true }
  | { ok: false; why: "too-fast" | "missed" | "extra" | "number" | "text"; missed: string[]; extra: string[] };

/** Size of a file or table, as a bucket, so the model sees no exact number. */
export type SizeBucket = "empty" | "small" | "medium" | "large";

/**
 * One fact as the model sees it: id, kind and structure only. Never a commit subject, row value,
 * author name, email or file content (INV-8, AC-17). Authors become slots: `A1`, `A2`…
 */
export type BriefFact =
  | { id: string; kind: "commit"; author: string; you: boolean; age: "hours" | "days" | "weeks" | "months" | "years" }
  | {
      id: string;
      kind: "file";
      /** Basename only. */
      name: string;
      ext: string;
      git: "clean" | "modified" | "untracked" | "ignored" | "none";
      secret: boolean;
      dir: boolean;
      rebuildable: boolean;
      size: SizeBucket;
    }
  | { id: string; kind: "row"; table: string; columns: string[] }
  | { id: string; kind: "table"; name: string; size: SizeBucket }
  | {
      id: string;
      kind: "package";
      /** Public package name. */
      name: string;
      exists: boolean;
      holding: boolean;
      installScripts: boolean;
      /** Created 30 days ago or less. */
      young: boolean;
      flagged: boolean;
    }
  | { id: string; kind: "text"; label: "branch" | "table" | "path" | "target" };

/** The redacted model input built by `brief(facts)`. */
export type Brief = {
  analyzer: AnalyzerName;
  /** `verb` and `sub` of the command only, not its arguments. */
  verb: Command["verb"];
  sub?: Command["sub"];
  severity: "high" | "critical";
  facts: BriefFact[];
  sets: FactSet[];
  target: string;
  decoys: string[];
  notes: NoteCode[];
};
