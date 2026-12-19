// zod mirrors of the core types that cross the wire (hook ⇄ daemon, daemon ⇄ phone, server ⇄
// playground). `satisfies` keeps each schema in step with its type in packages/core: a field the
// type requires and the schema lacks, or a shape that differs, fails the typecheck.
import { z } from "zod";
import type * as core from "../../core/src/index.ts";

const id = z.string().min(1);

export const AnalyzerName = z.enum([
  "git-push",
  "git-reset",
  "git-branch",
  "git-clean",
  "sqlite",
  "rm",
  "npm-publish",
  "npm-install",
  "fallback",
]) satisfies z.ZodType<core.AnalyzerName>;
export type AnalyzerName = z.infer<typeof AnalyzerName>;

export const Command = z.object({
  raw: z.string(),
  argv: z.array(z.string()),
  verb: z.string(),
  sub: z.string().optional(),
  cwd: z.string().nullable(),
  opaque: z.boolean(),
}) satisfies z.ZodType<core.Command>;
export type Command = z.infer<typeof Command>;

export const Classified = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pass") }),
  z.object({ kind: z.literal("tamper"), why: z.string() }),
  z.object({ kind: z.literal("check"), analyzer: AnalyzerName, command: Command, also: z.array(z.string()) }),
  z.object({ kind: z.literal("unknown-danger"), command: Command, target: z.string(), also: z.array(z.string()) }),
]) satisfies z.ZodType<core.Classified>;
export type Classified = z.infer<typeof Classified>;

const gitStatus = z.enum(["clean", "modified", "untracked", "ignored", "none"]);

export const Fact = z.discriminatedUnion("kind", [
  z.object({
    id,
    kind: z.literal("commit"),
    sha: z.string(),
    author: z.string(),
    email: z.string(),
    date: z.string(),
    subject: z.string(),
    you: z.boolean(),
  }),
  z.object({
    id,
    kind: z.literal("file"),
    path: z.string(),
    bytes: z.number().nonnegative(),
    git: gitStatus,
    secret: z.boolean(),
    dir: z.boolean(),
    rebuildable: z.boolean(),
  }),
  z.object({ id, kind: z.literal("row"), table: z.string(), rowid: z.number(), cells: z.record(z.string(), z.string()) }),
  z.object({ id, kind: z.literal("table"), name: z.string(), rows: z.number().int().nonnegative() }),
  z.object({
    id,
    kind: z.literal("package"),
    name: z.string(),
    exists: z.boolean(),
    createdAt: z.string().optional(),
    latest: z.string().optional(),
    holding: z.boolean(),
    weeklyDownloads: z.number().int().nonnegative().optional(),
    installScripts: z.boolean(),
    repo: z
      .object({ url: z.string(), stars: z.number().optional(), createdAt: z.string().optional(), pushedAt: z.string().optional() })
      .optional(),
    owner: z.object({ login: z.string(), followers: z.number().optional() }).optional(),
    flaggedIssues: z.number().int().nonnegative().optional(),
    monidUsd: z.number().nonnegative(),
  }),
  z.object({ id, kind: z.literal("text"), label: z.enum(["branch", "table", "path", "target"]), value: z.string() }),
]) satisfies z.ZodType<core.Fact>;
export type Fact = z.infer<typeof Fact>;

export const Unit = z.enum(["commits", "changes", "files", "rows", "tables", "packages"]) satisfies z.ZodType<core.Unit>;
export type Unit = z.infer<typeof Unit>;

export const FactSet = z.object({
  id,
  unit: Unit,
  factIds: z.array(id).max(9),
  total: z.number().int().nonnegative(),
}) satisfies z.ZodType<core.FactSet>;
export type FactSet = z.infer<typeof FactSet>;

export const NoteCode = z.enum([
  "remote-moved",
  "as-of-last-fetch",
  "reflog-recoverable",
  "scripts-not-run",
  "no-dry-run",
  "sample-only",
  "outside-project",
  "partial",
]) satisfies z.ZodType<core.NoteCode>;
export type NoteCode = z.infer<typeof NoteCode>;

export const Facts = z.object({
  analyzer: AnalyzerName,
  command: Command,
  cwd: z.string(),
  facts: z.array(Fact),
  sets: z.array(FactSet),
  target: z.string(),
  decoys: z.array(z.string()),
  typeBack: z.string().optional(),
  notes: z.array(NoteCode),
  severity: z.enum(["high", "critical"]),
  atRisk: z.number().int().nonnegative(),
  ms: z.number().nonnegative(),
}) satisfies z.ZodType<core.Facts>;
export type Facts = z.infer<typeof Facts>;

export const Kind = z.enum(["select-all", "type-number", "type-back"]) satisfies z.ZodType<core.Kind>;
export type Kind = z.infer<typeof Kind>;

export const Plan = z.object({
  kinds: z.array(Kind),
  target: z.string(),
  decoys: z.array(z.string()),
  minTarget: z.number().int().nonnegative(),
  minDecoys: z.number().int().nonnegative(),
  typeBack: z.string().optional(),
}) satisfies z.ZodType<core.Plan>;
export type Plan = z.infer<typeof Plan>;

export const ScreenChoice = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("select-all"), tiles: z.array(id) }),
  z.object({ kind: z.literal("type-number"), set: id }),
  z.object({ kind: z.literal("type-back"), fact: id }),
]) satisfies z.ZodType<core.ScreenChoice>;
export type ScreenChoice = z.infer<typeof ScreenChoice>;

/** The phone's answer. Typed text is capped so a paste cannot flood the daemon. */
export const Answer = z.union([
  z.object({ picked: z.array(id).max(9) }),
  z.object({ typed: z.string().max(200) }),
  z.object({ stop: z.literal(true) }),
]) satisfies z.ZodType<core.Answer>;
export type Answer = z.infer<typeof Answer>;
