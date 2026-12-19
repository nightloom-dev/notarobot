import type { Classified, ClassifyEnv } from "../command.ts";

/**
 * Classifies a whole Bash command (SPEC §5 triggers, §6). Tamper wins over everything; otherwise the
 * first risky sub-command is the one analysed. If parsing fails or the text is opaque and it holds a
 * danger word, the result is `unknown-danger`: parsing never fails open. Never throws.
 */
export function classify(text: string, cwd: string, env: ClassifyEnv): Classified {
  throw new Error("not implemented: A");
}
