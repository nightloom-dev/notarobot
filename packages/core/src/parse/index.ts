import type { Command } from "../command.ts";
import { lex, type Tok, type Word } from "./lex.ts";

/** A parsed simple command plus what classify needs beyond `Command`. */
export type Item = {
  c: Command;
  /** Verbs of the earlier stages of its pipeline: `curl … | sh` gives `sh` the upstream `["curl"]`. */
  upstream: string[];
  /** Where stdin comes from when the text does not show it as an argument. */
  stdin: "heredoc" | "file" | null;
  /** Run by `xargs`: its real arguments are unknown. */
  xargs: boolean;
  /** Redirection targets (`> out.txt`), for the tamper path check. */
  redirs: string[];
};

/**
 * Splits shell text into simple commands (SPEC §6): quotes, escapes, `&&`, `||`, `;`, `|`, `&`,
 * newlines, `( )`, `$( )` and backticks (inner text parsed too), redirections; unwraps env prefixes,
 * `env`, `sudo`, `command`, `exec`, `nohup`, `time`, `nice`, `timeout`, `xargs`, `bash|sh|zsh -c`;
 * tracks `cd <literal>` and `git -C`. Heredoc bodies are skipped and mark the command opaque.
 * `cwd` is the directory the whole text starts in. `home`, when given, expands `~` and `$HOME`.
 * Never throws.
 */
export function parse(text: string, cwd: string, home?: string): Command[] {
  return parseItems(text, cwd, home).items.map((i) => i.c);
}

/** `parse` with the extra facts classify needs; `broken` = unbalanced quotes, parens or substitutions. */
export function parseItems(text: string, cwd: string, home?: string): { items: Item[]; broken: boolean } {
  const items: Item[] = [];
  try {
    return { items, broken: script(text, cwd, home, items, 0) };
  } catch {
    return { items, broken: true };
  }
}

/** Joins `p` onto `cwd` and removes `.` and `..`. Null when `p` is relative and `cwd` unknown. */
export function resolve(cwd: string | null, p: string): string | null {
  if (!p.startsWith("/") && cwd === null) return null;
  const out: string[] = [];
  for (const part of (p.startsWith("/") ? p : `${cwd}/${p}`).split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return "/" + out.join("/");
}

const base = (w: string) => w.slice(w.lastIndexOf("/") + 1);
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const KEYWORDS = new Set(["!", "{", "}", "if", "then", "elif", "else", "do", "while", "until", "fi", "done"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "ash", "fish"]);

type Wrapper = { short: string; long: string[]; chdir?: string[]; then?: number };
/** Wrappers that run the rest of the words as a command: options taking a value, chdir options. */
const WRAPPERS: Record<string, Wrapper> = {
  env: { short: "uCS", long: ["--unset", "--chdir", "--split-string"], chdir: ["-C", "--chdir"] },
  sudo: {
    short: "ugpCDhrtUTR",
    long: ["--user", "--group", "--prompt", "--close-from", "--chdir", "--host", "--role", "--type", "--other-user"],
    chdir: ["-D", "--chdir"],
  },
  doas: { short: "uC", long: [] },
  command: { short: "", long: [] },
  builtin: { short: "", long: [] },
  exec: { short: "a", long: [] },
  nohup: { short: "", long: [] },
  time: { short: "fo", long: ["--format", "--output"] },
  nice: { short: "n", long: ["--adjustment"] },
  ionice: { short: "cnp", long: ["--class", "--classdata"] },
  stdbuf: { short: "ioe", long: [] },
  timeout: { short: "sk", long: ["--signal", "--kill-after"], then: 1 },
  xargs: {
    short: "ILnPsdEa",
    long: ["--max-args", "--max-procs", "--delimiter", "--arg-file", "--max-lines", "--max-chars", "--eof"],
  },
};
/** Per verb: options that name the directory it works in (folded into `cwd`, removed from argv). */
const DIR_OPTS: Record<string, string[]> = { npm: ["--prefix", "-C"], pnpm: ["-C", "--dir"], yarn: ["--cwd"], bun: ["--cwd"] };
/** Verbs with a subcommand, and their options that take a value before it. */
const SUB_OPTS: Record<string, string[]> = {
  npm: ["--registry", "--userconfig", "--cache", "-w", "--workspace"],
  pnpm: ["--filter", "-F"],
  yarn: [],
  bun: [],
  docker: ["-H", "--host", "--context", "-c", "--config", "-l", "--log-level"],
  kubectl: ["-n", "--namespace", "--context", "--kubeconfig", "--cluster", "--user", "-s", "--server"],
  gh: ["-R", "--repo"],
  terraform: [],
  tofu: [],
  aws: ["--profile", "--region", "--output", "--endpoint-url"],
};

/**
 * Skips the options of a wrapper starting at `i`. Returns the index of the first non-option word
 * and the directory a chdir option named (`undefined` if none, null if not literal).
 */
function skipOpts(ws: Word[], i: number, w: Wrapper): { i: number; dir?: Word } {
  let dir: Word | undefined;
  for (; i < ws.length; i++) {
    const a = ws[i]!.text;
    if (a === "--") return { i: i + 1, dir };
    if (!a.startsWith("-") || a === "-") break;
    const name = a.startsWith("--") ? a.split("=")[0]! : a.slice(0, 2);
    let takes = a.startsWith("--") && w.long.includes(name) && !a.includes("=");
    for (let k = 1; !a.startsWith("--") && k < a.length; k++) {
      if (w.short.includes(a.charAt(k))) {
        takes = k === a.length - 1; // `-u root` takes the next word, `-uroot` does not
        break;
      }
    }
    if (w.chdir?.includes(name)) dir = takes ? ws[i + 1] : { ...ws[i]!, text: a.includes("=") ? a.slice(a.indexOf("=") + 1) : a.slice(2) };
    if (takes) i++;
  }
  return { i, dir };
}

/** Parses `src` into `out`; returns true when the text is broken. */
function script(src: string, cwd0: string | null, home: string | undefined, out: Item[], depth: number): boolean {
  if (depth > 12) return true; // ponytail: nesting cap; deeper `bash -c "$(…)"` chains count as broken
  const { toks, broken: lexBroken } = lex(src, home);
  let broken = lexBroken;
  let cwd = cwd0;
  const stack: ({ cwd: string | null } | null)[] = []; // null marks the `()` of a function definition
  let upstream: string[] = [];
  let cur: Tok[] = [];

  const finish = (op: string) => {
    const tail = lexBroken && (cur.at(-1)?.end ?? 0) >= src.length; // the unterminated part is here
    const r = cur.length ? emit(src, cur, cwd, home, out, upstream, depth, tail) : { cwd, broken: false };
    broken ||= r.broken;
    cwd = r.cwd;
    upstream = (op === "|" || op === "|&") && r.verb ? [...upstream, r.verb] : [];
    cur = [];
  };
  for (const tok of toks) {
    if (tok.t !== "op") cur.push(tok);
    else if (tok.op === "(") {
      if (cur.some((t) => t.t === "word")) stack.push(null);
      else finish(";"), stack.push({ cwd });
    } else if (tok.op === ")") {
      finish(")");
      const saved = stack.pop();
      if (saved === undefined) broken = true;
      else if (saved) cwd = saved.cwd;
    } else finish(tok.op);
  }
  finish("end");
  return broken || stack.length > 0;
}

/** Builds one simple command from its tokens, recursing into substitutions and `-c` scripts. */
function emit(
  src: string,
  toks: Tok[],
  cwd: string | null,
  home: string | undefined,
  out: Item[],
  upstream: string[],
  depth: number,
  tail: boolean,
): { cwd: string | null; verb?: string; broken: boolean } {
  let broken = false;
  let stdin: Item["stdin"] = null;
  const words: Word[] = [];
  const redirs: Word[] = [];
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k]!;
    if (t.t === "word") words.push(t);
    else if (t.t === "redir") {
      const target = toks[k + 1];
      if (target?.t !== "word") continue;
      k++;
      redirs.push(target);
      if (t.op === "<<" || t.op === "<<-" || t.op === "<<<") stdin = "heredoc";
      else if ((t.op === "<" || t.op === "<>") && target.text !== "/dev/null") stdin = "file";
    }
  }
  for (const w of [...words, ...redirs]) for (const sub of w.subs) broken = script(sub, cwd, home, out, depth + 1) || broken;

  while (words[0] && KEYWORDS.has(words[0].text)) words.shift();

  // Unwrap: assignments, wrappers, `bash -c`, `eval`.
  let i = 0;
  let xargs = false;
  let ccwd = cwd;
  for (;;) {
    while (i < words.length && ASSIGN.test(words[i]!.text)) i++;
    const w = words[i];
    if (!w) break;
    const name = base(w.text);
    const wrap = WRAPPERS[name];
    if (name === "command" && /^-[vV]$/.test(words[i + 1]?.text ?? "")) break;
    if (wrap) {
      const r = skipOpts(words, i + 1, wrap);
      if (r.dir) ccwd = r.dir.dyn ? null : resolve(ccwd, r.dir.text);
      xargs ||= name === "xargs";
      i = r.i + (wrap.then ?? 0);
      continue;
    }
    let scriptWord: Word | undefined;
    let found = false;
    if (SHELLS.has(name) || name === "su") {
      for (let k = i + 1; k < words.length; k++) {
        const a = words[k]!.text;
        if (name === "su" ? a === "-c" || a === "--command" : /^-[A-Za-z]*c[A-Za-z]*$/.test(a)) {
          found = true;
          scriptWord = words.slice(k + 1).find((x) => !/^[-+]/.test(x.text));
          break;
        }
        if (name === "su" && a.startsWith("--command=")) {
          found = true;
          scriptWord = { ...words[k]!, text: a.slice(10) };
          break;
        }
        if (!/^[-+]/.test(a) && name !== "su") break;
        if (/^[-+][A-Za-z]*[oO]$|^--(rcfile|init-file)$/.test(a) || (name === "su" && /^-[sgG]$/.test(a))) k++;
      }
    }
    if (name === "eval" && words.length > i + 1) {
      found = true;
      const rest = words.slice(i + 1);
      scriptWord = { ...rest[0]!, text: rest.map((x) => x.text).join(" "), dyn: rest.some((x) => x.dyn) };
    }
    if (found && scriptWord && !scriptWord.dyn) {
      broken = script(scriptWord.text, ccwd, home, out, depth + 1) || broken;
      return { cwd, verb: name, broken };
    }
    break;
  }
  const rest = words.slice(i);
  if (!rest.length) return { cwd, broken };

  const argv = rest.map((w) => w.text);
  const verb = base(argv[0]!);
  // Directory options of git (before the subcommand) and of the package managers (anywhere).
  if (verb === "git") {
    for (let k = 1; k < argv.length && argv[k]!.startsWith("-"); ) {
      const a = argv[k]!;
      if (a === "-C") {
        ccwd = rest[k + 1]?.dyn !== false ? null : resolve(ccwd, argv[k + 1]!);
        argv.splice(k, 2);
        rest.splice(k, 2);
        continue;
      }
      if (/^--(git-dir|work-tree)(=|$)/.test(a)) ccwd = null;
      k += /^(-c|--git-dir|--work-tree|--namespace|--config-env)$/.test(a) ? 2 : 1;
    }
  }
  for (const opt of DIR_OPTS[verb] ?? []) {
    for (let k = argv.length - 1; k > 0; k--) {
      const a = argv[k]!;
      if (a !== opt && !a.startsWith(opt + "=")) continue;
      const val = a === opt ? rest[k + 1] : { ...rest[k]!, text: a.slice(opt.length + 1) };
      ccwd = !val || val.dyn ? null : resolve(ccwd, val.text);
      argv.splice(k, a === opt ? 2 : 1);
      rest.splice(k, a === opt ? 2 : 1);
    }
  }
  let sub: string | undefined;
  const subOpts = verb === "git" ? ["-c", "--git-dir", "--work-tree", "--namespace", "--config-env"] : SUB_OPTS[verb];
  if (subOpts) {
    for (let k = 1; k < argv.length; k++) {
      if (subOpts.includes(argv[k]!)) k++;
      else if (!argv[k]!.startsWith("-")) {
        sub = argv[k];
        break;
      }
    }
  }

  // Raw text: from the first word after keywords (or a leading redirection) to the last token.
  const start = Math.min(words[0]!.start, ...toks.filter((t) => t.t === "redir").map((t) => t.start));
  const end = Math.max(...toks.map((t) => t.end));
  const dyn = rest.some((w) => w.dyn) || redirs.some((w) => w.dyn);
  const c: Command = {
    raw: src.slice(start, end).trim(),
    argv,
    verb,
    ...(sub === undefined ? {} : { sub }),
    cwd: ccwd,
    opaque: dyn || xargs || stdin !== null || tail,
  };
  out.push({ c, upstream, stdin, xargs, redirs: redirs.map((w) => w.text) });

  if (verb === "cd" || verb === "pushd") {
    const t = rest.slice(1).find((w) => !/^-[LPe@]+$/.test(w.text));
    cwd = !t ? (home ?? null) : t.dyn || t.text === "-" || t.text.startsWith("~") ? null : resolve(cwd, t.text);
  } else if (verb === "popd") cwd = null;
  return { cwd, verb, broken };
}
