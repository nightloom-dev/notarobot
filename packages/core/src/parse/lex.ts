// Shell tokenizer for parse: words with quotes and escapes resolved, operators, redirections.
// `$( )`, backticks and `<( )` are kept in the word as written and their inner text is returned
// in `subs`, so parse can recurse into it with the cwd of that point. Heredoc bodies are skipped.

export type Word = {
  t: "word";
  /** Quotes and escapes resolved; `$VAR`, `$( )` and backticks kept as written. */
  text: string;
  /** Holds an expansion we cannot resolve: `$VAR`, `${…}`, `$( )`, backticks, `<( )`. */
  dyn: boolean;
  /** Inner scripts of `$( )`, backticks and `<( )`, in order. */
  subs: string[];
  start: number;
  end: number;
};
export type Tok = Word | { t: "op" | "redir"; op: string; start: number; end: number };

type Heredoc = { delim: string; strip: boolean };

const META = " \t\n;&|()<>";
const isMeta = (ch: string) => ch !== "" && META.includes(ch);
const OP = /&&|\|\||;;|\|&|[;&|()]/y;
const REDIR = /(?:\d+|&)?(?:<<<|<<-|<<|<>|<&|>>|>&|>\||<(?!\()|>(?!\())/y;
const ANSI: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", e: "\x1b", "0": "\0" };

// ---- closers: each returns the index just past the construct that opens at `i`, or -1 ----

const closeSingle = (s: string, i: number) => {
  const j = s.indexOf("'", i + 1);
  return j < 0 ? -1 : j + 1;
};

function closeEscaped(s: string, i: number, quote: string): number {
  for (let j = i + 1; j < s.length; j++) {
    const ch = s.charAt(j);
    if (ch === "\\") j++;
    else if (ch === quote) return j + 1;
  }
  return -1;
}

/** One quoted or substituted span starting at `j`, or a single character. */
function skipOne(s: string, j: number): number {
  const ch = s.charAt(j);
  const nx = s.charAt(j + 1);
  if (ch === "\\") return Math.min(j + 2, s.length);
  if (ch === "'") return closeSingle(s, j);
  if (ch === '"') return closeDouble(s, j);
  if (ch === "`") return closeEscaped(s, j, "`");
  if (ch === "$" && nx === "{") return closeBrace(s, j + 1);
  if (ch === "$" && nx === "'") return closeEscaped(s, j + 1, "'");
  if (ch === "$" && nx === "(") return closeParen(s, j + 1);
  return j + 1;
}

function closeDouble(s: string, i: number): number {
  for (let j = i + 1; j < s.length; ) {
    const ch = s.charAt(j);
    if (ch === '"') return j + 1;
    if (ch === "'") j++;
    else j = skipOne(s, j);
    if (j < 0) return -1;
  }
  return -1;
}

function closeBrace(s: string, i: number): number {
  let depth = 0;
  for (let j = i; j < s.length; ) {
    const ch = s.charAt(j);
    if (ch === "{") depth++;
    if (ch === "}" && --depth === 0) return j + 1;
    j = ch === "{" || ch === "}" ? j + 1 : skipOne(s, j);
    if (j < 0) return -1;
  }
  return -1;
}

/** Past the `)` matching the `(` at `i`: aware of quotes, nesting, comments and heredoc bodies. */
export function closeParen(s: string, i: number): number {
  let depth = 0;
  const pending: Heredoc[] = [];
  for (let j = i; j < s.length; ) {
    const ch = s.charAt(j);
    if (ch === "\n" && pending.length) {
      j = skipBodies(s, j + 1, pending);
    } else if (ch === "(" || ch === ")") {
      depth += ch === "(" ? 1 : -1;
      if (depth === 0) return j + 1;
      j++;
    } else if (ch === "#" && (j === 0 || " \t\n;&|(".includes(s.charAt(j - 1)))) {
      const k = s.indexOf("\n", j);
      j = k < 0 ? s.length : k;
    } else if (s.startsWith("<<<", j)) {
      j += 3;
    } else if (s.startsWith("<<", j)) {
      const h = readHeredoc(s, j);
      if (h) pending.push(h.doc);
      j = h ? h.end : j + 2;
    } else {
      j = skipOne(s, j);
      if (j < 0) return -1;
    }
  }
  return -1;
}

// ---- heredocs ----

function readHeredoc(s: string, i: number): { doc: Heredoc; end: number } | null {
  let j = i + 2;
  const strip = s.charAt(j) === "-";
  if (strip) j++;
  while (s.charAt(j) === " " || s.charAt(j) === "\t") j++;
  const w = readWord(s, j);
  return w.text ? { doc: { delim: w.text, strip }, end: w.end } : null;
}

/** Skips the bodies of the pending heredocs, starting at the line after the operator. */
function skipBodies(s: string, j: number, pending: Heredoc[]): number {
  for (const d of pending.splice(0)) {
    while (j < s.length) {
      const nl = s.indexOf("\n", j);
      const e = nl < 0 ? s.length : nl;
      const line = s.slice(j, e);
      j = Math.min(e + 1, s.length);
      if ((d.strip ? line.replace(/^\t+/, "") : line) === d.delim) break;
    }
  }
  return j;
}

// ---- words ----

/** Reads one word at `i`. `broken` = an unterminated quote or substitution ran to the end. */
export function readWord(s: string, i: number, home?: string): Word & { broken: boolean } {
  const start = i;
  let text = "";
  let dyn = false;
  let broken = false;
  const subs: string[] = [];

  const rest = (j: number) => {
    broken = true;
    dyn = true;
    text += s.slice(j);
    return s.length;
  };
  const dollar = (j: number, quoted: boolean): number => {
    const nx = s.charAt(j + 1);
    if (nx === "(") {
      const k = closeParen(s, j + 1);
      if (k < 0) return rest(j);
      if (s.charAt(j + 2) !== "(") subs.push(s.slice(j + 2, k - 1)); // `$((` is arithmetic
      text += s.slice(j, k);
      dyn = true;
      return k;
    }
    if (nx === "{") {
      const k = closeBrace(s, j + 1);
      if (k < 0) return rest(j);
      if (s.slice(j + 2, k - 1) === "HOME" && home) text += home;
      else (text += s.slice(j, k)), (dyn = true);
      return k;
    }
    if (nx === "'" && !quoted) {
      const k = closeEscaped(s, j + 1, "'");
      if (k < 0) return rest(j);
      text += s.slice(j + 2, k - 1).replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|[\s\S])/g, (_, e: string) =>
        e[0] === "x" ? String.fromCharCode(parseInt(e.slice(1), 16)) : /^[0-7]+$/.test(e) && e !== "0"
          ? String.fromCharCode(parseInt(e, 8)) : (ANSI[e] ?? e),
      );
      return k;
    }
    if (nx === '"' && !quoted) return j + 1; // `$"…"` reads as `"…"`
    const m = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(s.slice(j + 1, j + 80));
    if (!m) return (text += "$"), j + 1;
    if (m[0] === "HOME" && home) text += home;
    else (text += "$" + m[0]), (dyn = true);
    return j + 1 + m[0].length;
  };
  const backtick = (j: number): number => {
    const k = closeEscaped(s, j, "`");
    if (k < 0) return rest(j);
    subs.push(s.slice(j + 1, k - 1).replace(/\\([`$\\])/g, "$1"));
    text += s.slice(j, k);
    dyn = true;
    return k;
  };
  const double = (j: number): number => {
    for (let k = j + 1; k < s.length; ) {
      const ch = s.charAt(k);
      if (ch === '"') return k + 1;
      if (ch === "\\") {
        const nx = s.charAt(k + 1);
        if (nx !== "\n") text += '$`"\\'.includes(nx) && nx !== "" ? nx : "\\" + nx;
        k += 2;
      } else if (ch === "$") k = dollar(k, true);
      else if (ch === "`") k = backtick(k);
      else (text += ch), k++;
    }
    broken = true;
    return s.length;
  };

  while (i < s.length) {
    const ch = s.charAt(i);
    if (isMeta(ch)) break;
    if (ch === "\\") {
      if (s.charAt(i + 1) !== "\n") text += s.charAt(i + 1);
      i += 2;
    } else if (ch === "'") {
      const k = closeSingle(s, i);
      if (k < 0) {
        broken = true;
        text += s.slice(i + 1);
        i = s.length;
      } else (text += s.slice(i + 1, k - 1)), (i = k);
    } else if (ch === '"') i = double(i);
    else if (ch === "$") i = dollar(i, false);
    else if (ch === "`") i = backtick(i);
    else if (ch === "~" && i === start && home && (s.charAt(i + 1) === "/" || i + 1 === s.length || isMeta(s.charAt(i + 1)))) {
      text += home;
      i++;
    } else (text += ch), i++;
  }
  return { t: "word", text, dyn, subs, start, end: Math.min(i, s.length), broken };
}

// ---- tokens ----

/** Tokenizes shell text. `broken` = an unterminated quote, substitution or heredoc delimiter. */
export function lex(s: string, home?: string): { toks: Tok[]; broken: boolean } {
  const toks: Tok[] = [];
  const pending: Heredoc[] = [];
  let broken = false;
  let i = 0;
  while (i < s.length) {
    const ch = s.charAt(i);
    if (ch === " " || ch === "\t" || ch === "\r") i++;
    else if (ch === "\\" && s.charAt(i + 1) === "\n") i += 2;
    else if (ch === "\n") {
      toks.push({ t: "op", op: "\n", start: i, end: i + 1 });
      i = pending.length ? skipBodies(s, i + 1, pending) : i + 1;
    } else if (ch === "#") {
      const k = s.indexOf("\n", i);
      i = k < 0 ? s.length : k;
    } else if ((ch === "<" || ch === ">") && s.charAt(i + 1) === "(") {
      const k = closeParen(s, i + 1);
      const end = k < 0 ? s.length : k;
      broken ||= k < 0;
      toks.push({ t: "word", text: s.slice(i, end), dyn: true, subs: k < 0 ? [] : [s.slice(i + 2, k - 1)], start: i, end });
      i = end;
    } else if (((REDIR.lastIndex = i), REDIR.test(s)) && !s.startsWith("&&", i)) {
      const op = s.slice(i, REDIR.lastIndex).replace(/^\d+|^&(?=>)/, "");
      toks.push({ t: "redir", op, start: i, end: REDIR.lastIndex });
      i = REDIR.lastIndex;
      if (op === "<<" || op === "<<-") {
        while (s.charAt(i) === " " || s.charAt(i) === "\t") i++;
        const w = readWord(s, i);
        if (w.text) pending.push({ delim: w.text, strip: op === "<<-" });
        else broken = true;
        if (w.end > i) toks.push(w), (i = w.end);
      }
    } else if (((OP.lastIndex = i), OP.test(s))) {
      toks.push({ t: "op", op: s.slice(i, OP.lastIndex), start: i, end: OP.lastIndex });
      i = OP.lastIndex;
    } else {
      const w = readWord(s, i, home);
      broken ||= w.broken;
      toks.push(w);
      i = w.end > i ? w.end : i + 1;
    }
  }
  return { toks, broken };
}
