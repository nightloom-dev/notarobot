// The OpenUI library of the challenge screen, without React (SPEC §7.1): component names, props as
// zod objects (positional in key order) and tool names. The web gives each component a React
// renderer under the same name and props; the prompt and the parser use `library`, whose
// components render nothing.
import { action, createLibrary, defineComponent, tagSchemaId } from "@openuidev/lang-core";
import { reactive } from "@openuidev/lang-core/runtime";
import { z } from "zod";

/** A component spec with no renderer; `ref` is what a parent's props use for it. */
const spec = <T extends z.ZodObject>(name: string, description: string, props: T) =>
  defineComponent({ name, description, props, component: null });

/**
 * Hard text limits in characters, counted as written (a placeholder such as `{what:unrecoverable}`
 * counts in full). The zod schemas, the component descriptions the prompt shows and lint all use them.
 */
export const MAX_TEXT = { title: 70, consequence: 90, unit: 20, label: 40, note: 80 } as const;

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
  `The real total of a set in distorted digits. Code writes the number; the model never does. Hard limit: unit at most ${MAX_TEXT.unit} characters.`,
  z.object({ set: setId, unit: z.string().max(MAX_TEXT.unit).describe("What is counted, no digits") }),
);

export const NumberEntry = spec(
  "NumberEntry",
  `A numeric input; accepts 1284 and 1,284. Hard limit: label at most ${MAX_TEXT.label} characters.`,
  z.object({ label: z.string().max(MAX_TEXT.label).describe("No digits"), typed: reactive(z.string()) }),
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
  `One line about an honest unknown, such as a remote that moved since the last fetch. Hard limit: text at most ${MAX_TEXT.note} characters.`,
  z.object({ text: z.string().max(MAX_TEXT.note).describe("No digits") }),
);

export const Challenge = spec(
  "Challenge",
  `The root: the I'm-not-a-robot header, timer, strikes, title, body, Verify and Stop buttons. Hard limits: title at most ${MAX_TEXT.title} characters; consequence at most ${MAX_TEXT.consequence} characters counted as written, every placeholder in full.`,
  z.object({
    title: z.string().max(MAX_TEXT.title).describe("The question, no digits"),
    consequence: z
      .string()
      .max(MAX_TEXT.consequence)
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

/** The library without renderers, for the prompt and the parser. */
export const library = createLibrary({ components, root: ROOT });

/** Shown in signatures as `LogQuery`: the result of `Query("log", …)`, a `LogResponse` of packages/api. */
const logQuery = z.unknown();
tagSchemaId(logQuery, "LogQuery");

export const LogScreen = spec(
  "LogScreen",
  "The history: totals (challenges, careless answers caught, what was saved by unit), then one row per challenge with its command, kind, verdict, solve time and first-try flag.",
  z.object({ title: z.string(), log: logQuery }),
);

/** The log screen's components: not in `library`, so the challenge prompt never offers them. */
export const logComponents = [LogScreen];

/**
 * The log screen program (SPEC §4.1 scene 8, AC-21). Code-written, not linted: the history comes
 * from `Query("log")`, whose default is an empty log so the screen renders before it answers.
 */
export const LOG_SCREEN = `root = LogScreen("What you read before it ran", log)
log = Query("${TOOLS.log}", {limit: 50}, {entries: [], totals: {challenges: 0, caught: 0, saved: {}}})`;
