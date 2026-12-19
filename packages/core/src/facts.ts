// What an analyzer found out by its read-only dry run (SPEC §5). Written by stream A;
// produced by the analyzers (B), read by challenges (C), screen (D) and views (E).
import type { AnalyzerName, Command } from "./command.ts";

/** A commit that a push, reset or branch delete would lose, land or keep. */
export type CommitFact = {
  id: string;
  kind: "commit";
  sha: string;
  /** Author name as git records it. Never sent to the model. */
  author: string;
  /** Author email. Never sent to the model. */
  email: string;
  /** Author date, ISO 8601. */
  date: string;
  /** First line of the message. Never sent to the model. */
  subject: string;
  /** True when the author email equals `git config user.email` of the repo. */
  you: boolean;
};

/** A file or folder that `rm`, `git clean`, `git reset` or `npm publish` touches. Contents are never read. */
export type FileFact = {
  id: string;
  kind: "file";
  /** Relative to the effective cwd. */
  path: string;
  bytes: number;
  /** `none` = not inside a git work tree. */
  git: "clean" | "modified" | "untracked" | "ignored" | "none";
  /** The name looks like a secret (`.env`, `*.pem`, `id_rsa*`…, SPEC §5). Flag only. */
  secret: boolean;
  dir: boolean;
  /** Build output or dependencies that a build or install brings back (`node_modules`, `dist`). */
  rebuildable: boolean;
};

/** A row a SQL statement would delete or change, read from the temporary copy. */
export type RowFact = {
  id: string;
  kind: "row";
  table: string;
  rowid: number;
  /** At most 4 columns, each value cut to 40 characters. Never sent to the model. */
  cells: Record<string, string>;
};

/** A table a statement would drop, with its row count. */
export type TableFact = { id: string; kind: "table"; name: string; rows: number };

/** An npm package from the registry and Monid (GitHub) facts. */
export type PackageFact = {
  id: string;
  kind: "package";
  name: string;
  /** False when the registry answers 404. */
  exists: boolean;
  /** `time.created`, ISO 8601. */
  createdAt?: string;
  latest?: string;
  /** The latest version is an npm security holding version (`0.0.1-security`). */
  holding: boolean;
  weeklyDownloads?: number;
  /** The latest manifest has `preinstall`, `install` or `postinstall`. */
  installScripts: boolean;
  repo?: { url: string; stars?: number; createdAt?: string; pushedAt?: string };
  owner?: { login: string; followers?: number };
  /** GitHub issues that call the package malicious or a typosquat (Monid search). */
  flaggedIssues?: number;
  /** What Monid charged for this package's facts, in USD. 0 without Monid. */
  monidUsd: number;
};

/** A plain value the human may have to type back. */
export type TextFact = { id: string; kind: "text"; label: "branch" | "table" | "path" | "target"; value: string };

export type Fact = CommitFact | FileFact | RowFact | TableFact | PackageFact | TextFact;

export type Unit = "commits" | "changes" | "files" | "rows" | "tables" | "packages";

/** A named group of facts: `lost`, `landing`, `staying`, `affected`, `uploaded`… */
export type FactSet = {
  id: string;
  unit: Unit;
  /** A sample of at most 9 fact ids, in display order. */
  factIds: string[];
  /** The real count, which may exceed the sample. */
  total: number;
};

/** Honest unknowns the screen states with a `Note`. */
export type NoteCode =
  | "remote-moved"
  | "as-of-last-fetch"
  | "reflog-recoverable"
  | "scripts-not-run"
  | "no-dry-run"
  | "sample-only"
  | "outside-project"
  /** A cap was hit: totals are lower bounds. */
  | "partial";

export type Facts = {
  analyzer: AnalyzerName;
  command: Command;
  /** The directory the analyzer ran in. */
  cwd: string;
  facts: Fact[];
  sets: FactSet[];
  /** Id of the set the human must recognise (what is at risk). */
  target: string;
  /** Ids of sets with real facts that are not at risk. */
  decoys: string[];
  /** Id of the text fact for a type-back challenge, when one is possible. */
  typeBack?: string;
  notes: NoteCode[];
  severity: "high" | "critical";
  /** How much is at risk; 0 means the command passes with no challenge. */
  atRisk: number;
  /** How long the dry run took. */
  ms: number;
};
