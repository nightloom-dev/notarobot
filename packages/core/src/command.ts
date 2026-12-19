// Shared types of a parsed shell command and its classification (SPEC §6).
// Written by stream A; used by the hook and guard (C) and the analyzers (B).

/** One simple command after parsing: wrappers removed, quotes resolved, effective cwd applied. */
export type Command = {
  /** This sub-command's own text, as the agent typed it: `git push --force origin main`. */
  raw: string;
  /**
   * The words after unwrapping (`VAR=x`, `env`, `sudo`, `nohup`, `timeout N`, `bash -c "…"`),
   * with quotes and escapes resolved. `argv[0]` is the verb.
   */
  argv: string[];
  /** The program: `git`, `rm`, `sqlite3`, `npm`, `find`… (basename, so `/usr/bin/git` is `git`). */
  verb: string;
  /** The subcommand for verbs that have one: `push` in `git -C ../app push`, `publish` in `npm publish`. */
  sub?: string;
  /** Effective working directory after `cd <literal>` and `git -C <dir>`; null = unknown (`cd "$DIR"`). */
  cwd: string | null;
  /** True when part of the text could not be parsed (heredoc body, unbalanced quotes, `xargs` arguments). */
  opaque: boolean;
};

/** The analyzers of SPEC §5. `fallback` has no dry run: the challenge is a type-back of the target. */
export type AnalyzerName =
  | "git-push"
  | "git-reset"
  | "git-branch"
  | "git-clean"
  | "sqlite"
  | "rm"
  | "npm-publish"
  | "npm-install"
  | "fallback";

/**
 * The strongest result over a whole chain (`a && b; c | d`):
 * - `pass`: nothing risky; the hook prints nothing.
 * - `tamper`: touches the daemon port, the config dir, the `notarobot` bin or Claude settings; denied at once.
 * - `check`: the first risky sub-command, analysed by `analyzer`.
 * - `unknown-danger`: a danger word with no dry run possible (opaque input, unknown cwd, `xargs rm`).
 * `also` lists the raw text of the other sub-commands in the chain ("this command also runs …").
 */
export type Classified =
  | { kind: "pass" }
  | { kind: "tamper"; why: string }
  | { kind: "check"; analyzer: AnalyzerName; command: Command; also: string[] }
  | {
      kind: "unknown-danger";
      command: Command;
      /** What the human types back: the last path, branch, table or resource name, else the raw text. */
      target: string;
      also: string[];
    };

/** What `classify` needs to know to spot tampering. */
export type ClassifyEnv = {
  /** The daemon port (7787 unless NOTAROBOT_PORT is set). */
  port: number;
  /** The config dir that holds the pairing token: `~/.config/notarobot`, absolute. */
  configDir: string;
  /** The user's home, to resolve `~` in paths. */
  home: string;
};
