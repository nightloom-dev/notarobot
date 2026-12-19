// The only entry of packages/screen: the OpenUI library of the challenge screen without React
// (SPEC §7.1), the prompt, lint, the default and log screens. The web gives each component a React
// renderer under the same name and props. Written by stream D.
export {
  Challenge,
  components,
  FactList,
  library,
  Note,
  NumberEntry,
  ROOT,
  TileGrid,
  TOOLS,
  TypeBack,
  WarpedNumber,
} from "./library.ts";
export { dataBlock, EXAMPLE, promptFor, screenSystemPrompt } from "./prompt.ts";
export { lint, MAX_PROGRAM } from "./lint.ts";
export type { LintResult } from "./lint.ts";
export { defaultScreen, NOTE_TEXT } from "./default.ts";

/** The log screen program, reading history through `Query("log")`. Empty until stream D writes it. */
export const LOG_SCREEN: string = "";
