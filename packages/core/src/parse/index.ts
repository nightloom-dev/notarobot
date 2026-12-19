import type { Command } from "../command.ts";

/**
 * Splits shell text into simple commands (SPEC §6): quotes, escapes, `&&`, `||`, `;`, `|`, `&`,
 * newlines, `( )`, `$( )` and backticks (inner text parsed too), redirections; unwraps env prefixes,
 * `env`, `sudo`, `command`, `exec`, `nohup`, `time`, `nice`, `timeout`, `xargs`, `bash|sh|zsh -c`;
 * tracks `cd <literal>` and `git -C`. Heredoc bodies are skipped and mark the command opaque.
 * `cwd` is the directory the whole text starts in. Never throws.
 */
export function parse(text: string, cwd: string): Command[] {
  throw new Error("not implemented: A");
}
