// The OpenUI library of the challenge screen, without React (SPEC §7.1): component names, props as
// zod objects (positional in key order), tool names, the prompt, lint, default and log screens.
// The web gives each component a React renderer under the same name and props. Written by stream D.
import { action, defineComponent } from "@openuidev/lang-core";
import { reactive } from "@openuidev/lang-core/runtime";
import { z } from "zod";
import type { Brief, Facts, Plan, ScreenChoice } from "../../core/src/index.ts";

/** A component spec with no renderer; `ref` is what a parent's props use for it. */
const spec = <T extends z.ZodObject>(name: string, description: string, props: T) =>
  defineComponent({ name, description, props, component: null });

const id = z.string().describe("A fact id from the brief");
const setId = z.string().describe("A set id from the brief");

export const TileGrid = spec(
  "TileGrid",
  "Tiles the human ticks. Code draws each tile from its fact: commit, file, row or package card.",
  z.object({
    tiles: z.array(id).min(2).max(9).describe("Unique fact ids: target and decoy facts mixed, in display order"),
    columns: z.union([z.literal(2), z.literal(3)]),
    picked: reactive(z.array(z.string())),
  }),
);

export const WarpedNumber = spec(
  "WarpedNumber",
  "The real total of a set in distorted digits. Code writes the number; the model never does.",
  z.object({ set: setId, unit: z.string().max(20).describe("What is counted, no digits") }),
);

export const NumberEntry = spec(
  "NumberEntry",
  "A numeric input; accepts 1284 and 1,284.",
  z.object({ label: z.string().max(40).describe("No digits"), typed: reactive(z.string()) }),
);

export const TypeBack = spec(
  "TypeBack",
  "A text fact (branch, table, path or command target) in distorted text, and an input to type it back.",
  z.object({ fact: id, typed: reactive(z.string()) }),
);

export const FactList = spec(
  "FactList",
  "A readable list of a set's sample facts, for context.",
  z.object({ set: setId, max: z.number().int().min(3).max(12).describe("Most items to show") }),
);

export const Note = spec(
  "Note",
  "One line about an honest unknown, such as a remote that moved since the last fetch.",
  z.object({ text: z.string().max(80).describe("No digits") }),
);

export const Challenge = spec(
  "Challenge",
  "The root: the I'm-not-a-robot header, timer, strikes, title, body, Verify and Stop buttons.",
  z.object({
    title: z.string().max(70).describe("The question, no digits"),
    consequence: z
      .string()
      .max(90)
      .describe("What is lost, no digits; placeholders {n:<set>}, {who:<set>}, {what:<set>}"),
    body: z.array(z.union([TileGrid.ref, WarpedNumber.ref, NumberEntry.ref, TypeBack.ref, FactList.ref, Note.ref])),
    submit: action(),
    result: z.any().describe("The answer mutation"),
  }),
);

/** Every component, root first. */
export const components = [Challenge, TileGrid, WarpedNumber, NumberEntry, TypeBack, FactList, Note];

/** The root component of every challenge program. */
export const ROOT = "Challenge";

/** Tool names: Mutation `answer({ picked?, typed? })` and Query `log({ limit? })`. */
export const TOOLS = { answer: "answer", log: "log" } as const;

export type LintResult = { ok: true; choice: ScreenChoice } | { ok: false; errors: string[] };

/** The system prompt (library, rules, the canonical example) and the user message (the brief and plan). */
export function promptFor(brief: Brief, plan: Plan): { system: string; user: string } {
  throw new Error("not implemented: D");
}

/**
 * Checks a model program against the facts and plan (SPEC §7.2) and reads what it asks. Rejects
 * parser errors, a root other than Challenge, unknown ids or sets, a wrong tile mix, digits in model
 * text, unknown placeholders, URLs, over 2,000 characters, and a mutation not in the canonical shape.
 */
export function lint(program: string, facts: Facts, plan: Plan): LintResult {
  throw new Error("not implemented: D");
}

/** The deterministic screen for these facts, used on lint failure, model error, timeout or no key. */
export function defaultScreen(facts: Facts, plan: Plan): { program: string; choice: ScreenChoice } {
  throw new Error("not implemented: D");
}

/** The log screen program, reading history through `Query("log")`. Empty until stream D writes it. */
export const LOG_SCREEN: string = "";
