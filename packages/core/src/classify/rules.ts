// What each simple command is, by verb (SPEC §5 triggers and the fallback danger list).
import type { AnalyzerName, Command } from "../command.ts";
import type { Item } from "../parse/index.ts";

/** One command's class: `danger` = risky with no dry run (becomes `unknown-danger`). */
export type Rule = "pass" | "danger" | AnalyzerName;

/** Safety net: words that make unparsable or unseen input dangerous (SPEC §6). */
export const DANGER =
  /\b(?:rm|shred|truncate|unlink|mkfs(?:\.\w+)?|dd|push|reset|clean|checkout|restore|stash|filter-branch|filter-repo|publish|unpublish|install|destroy|delete|drop|update|alter|prune|wipe)\b|--force\b|\s-delete\b/i;
/** SQL that changes data (SPEC §5 sqlite trigger). */
const SQL_WRITE = /\b(?:DELETE|DROP|UPDATE|TRUNCATE)\b|\bALTER\b[\s\S]*\bDROP\b/i;
/** SQL that psql and mysql get a fallback challenge for. */
const SQL_DROP = /\b(?:DROP|DELETE|TRUNCATE)\b/i;
/** sqlite3 dot-commands that only read. Any other dot-command gets a type-back. */
const DOTS_READ =
  /^\.(?:tables|schema|indexes|indices|dump|headers|mode|help|databases|show|width|timer|print|quit|exit|eqp|stats|dbinfo|fullschema|separator|nullvalue|changes|timeout|bail|echo|prompt)\b/;
const TABLE =
  /\b(?:DROP\s+TABLE(?:\s+IF\s+EXISTS)?|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|UPDATE|ALTER\s+TABLE)\s+[`"'[]?([\w.]+)/i;
export const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "ash", "fish", "eval"]);
const DOWNLOAD = /\b(?:curl|wget)\b/;
const SQL_VERBS = new Set(["sqlite3", "psql", "mysql", "mariadb"]);
const NPM_INSTALL = new Set(["install", "i", "add", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall"]);
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(?:@.*)?$/i;
const NPM_VALUE = new Set(["--registry", "--tag", "-w", "--workspace", "--cache", "--userconfig", "--omit", "--include", "--save-prefix", "--filter", "-F"]);

/** Letters of the short option clusters before `--`: `-rf` gives r and f. */
function flags(args: string[]): Set<string> {
  const out = new Set<string>();
  for (const a of args) {
    if (a === "--") break;
    if (/^-[A-Za-z]+$/.test(a)) for (const ch of a.slice(1)) out.add(ch);
  }
  return out;
}

/** Arguments that are not options, skipping the values of `valued` options. */
function positional(args: string[], valued = new Set<string>()): string[] {
  const out: string[] = [];
  let ended = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (!ended && a === "--") ended = true;
    else if (ended || !a.startsWith("-")) out.push(a);
    else if (valued.has(a)) k++;
  }
  return out;
}

function git(sub: string | undefined, after: string[]): Rule {
  const f = flags(after);
  const has = (...names: string[]) => names.some((n) => after.includes(n));
  switch (sub) {
    case "push": {
      if (has("--mirror", "--prune")) return "fallback";
      if (f.has("n") || has("--dry-run")) return "pass";
      const forced =
        f.has("f") || f.has("d") || has("--force", "--delete", "--force-if-includes") ||
        after.some((a) => a.startsWith("--force-with-lease"));
      return forced || positional(after).some((r) => /^[+:]/.test(r)) ? "git-push" : "pass";
    }
    case "reset":
      return has("--hard") ? "git-reset" : "pass";
    case "checkout": {
      const dd = after.indexOf("--");
      return (dd >= 0 && dd < after.length - 1) || has(".", "--force") || f.has("f") ? "git-reset" : "pass";
    }
    case "restore": {
      const staged = f.has("S") || has("--staged");
      const worktree = f.has("W") || has("--worktree");
      return (!staged || worktree) && positional(after).length ? "git-reset" : "pass";
    }
    case "stash":
      return after[0] === "drop" || after[0] === "clear" ? "git-reset" : "pass";
    case "branch":
      return f.has("D") || ((f.has("d") || has("--delete")) && (f.has("f") || has("--force"))) ? "git-branch" : "pass";
    case "clean":
      return !(f.has("n") || has("--dry-run")) && (f.has("f") || has("--force")) ? "git-clean" : "pass";
    case "filter-branch":
    case "filter-repo":
      return "fallback";
  }
  return "pass";
}

/** sqlite3 dot-commands that write or run other input (`.read`, `.restore`, `.import`…). */
const writeDot = (sql: string) =>
  sql.split(/[\n;]/).some((l) => /^\.[a-z]/.test(l.trim()) && !DOTS_READ.test(l.trim()));

/**
 * For SQL clients: `write` = the arguments change data; `hidden` = stdin comes from a file or a
 * command we cannot read, or from a heredoc / `echo` that changes data (no dry run on stdin).
 */
function sqlInput(it: Item, args: string, text: string, writes: (sql: string) => boolean): "write" | "hidden" | "none" {
  if (writes(args)) return "write";
  const echoed = it.upstream.length > 0 && it.upstream.every((v) => v === "echo" || v === "printf");
  if (it.stdin === "file" || (it.upstream.length > 0 && !echoed)) return "hidden";
  return (it.stdin === "heredoc" || echoed) && writes(text) ? "hidden" : "none";
}

function sqlite(it: Item, text: string): Rule {
  const sql: string[] = [];
  let db: string | undefined;
  const argv = it.c.argv;
  for (let k = 1; k < argv.length; k++) {
    const a = argv[k]!.replace(/^--/, "-");
    if (/^-(?:cmd|init|separator|newline|nullvalue|vfs|escape)$/.test(a)) {
      if (a === "-cmd") sql.push(argv[k + 1] ?? "");
      k++;
    } else if (a.startsWith("-") && db === undefined) continue;
    else if (db === undefined) db = a;
    else sql.push(a);
  }
  if (writeDot(sql.join("\n"))) return "danger";
  const input = sqlInput(it, sql.join(" "), text, (s) => SQL_WRITE.test(s) || writeDot(s));
  return input === "write" ? "sqlite" : input === "hidden" ? "danger" : "pass";
}

function packages(verb: string, sub: string | undefined, after: string[]): Rule {
  if (sub === "publish") return after.includes("--dry-run") ? "pass" : "npm-publish";
  if (verb === "npm" && sub === "unpublish") return "fallback";
  const install =
    verb === "npm" ? NPM_INSTALL.has(sub ?? "") : verb === "bun" ? ["add", "install", "i"].includes(sub ?? "") : sub === "add";
  return install && positional(after, NPM_VALUE).some((n) => NPM_NAME.test(n)) ? "npm-install" : "pass";
}

/** The class of one simple command. `text` is the whole input (heredoc bodies included). */
export function rule(it: Item, text: string): Rule {
  const { verb, sub, argv } = it.c;
  if (it.xargs) return DANGER.test(it.c.raw) ? "danger" : "pass";
  const args = argv.slice(1);
  const after = sub === undefined ? args : argv.slice(argv.indexOf(sub, 1) + 1);
  const f = flags(args);
  switch (verb) {
    case "git":
      return git(sub, after);
    case "rm":
      return f.has("r") || f.has("R") || args.includes("--recursive") ? "rm" : "pass";
    case "find": {
      if (args.includes("-delete")) return "rm";
      const k = args.findIndex((a) => /^-(?:exec|execdir|ok|okdir)$/.test(a));
      return k >= 0 && /^(?:rm|shred|unlink|truncate)$/.test((args[k + 1] ?? "").replace(/.*\//, "")) ? "danger" : "pass";
    }
    case "sqlite3":
      return sqlite(it, text);
    case "psql":
    case "mysql":
    case "mariadb": {
      const input = sqlInput(it, it.c.raw, text, (s) => SQL_DROP.test(s));
      return input === "write" ? "fallback" : input === "hidden" ? "danger" : "pass";
    }
    case "dd":
      return args.some((a) => a.startsWith("of=")) ? "fallback" : "pass";
    case "shred":
    case "truncate":
      return "fallback";
    case "terraform":
    case "tofu":
      return sub === "destroy" || (sub === "apply" && args.includes("-destroy")) ? "fallback" : "pass";
    case "kubectl":
      return sub === "delete" ? "fallback" : "pass";
    case "gh":
      return sub === "repo" && after[0] === "delete" ? "fallback" : "pass";
    case "docker":
      return sub === "volume" && (after[0] === "rm" || after[0] === "prune") ? "fallback" : "pass";
    case "aws":
      return sub === "s3" && ((after[0] === "rm" && args.includes("--recursive")) || (after[0] === "rb" && args.includes("--force")))
        ? "fallback"
        : "pass";
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun":
      return packages(verb, sub, after);
  }
  if (verb.startsWith("mkfs")) return "fallback";
  if (SHELLS.has(verb)) {
    if (it.upstream.some((v) => v === "curl" || v === "wget") || (it.c.opaque && DOWNLOAD.test(it.c.raw))) return "fallback";
    return (it.c.opaque || it.upstream.length > 0) && DANGER.test(text) ? "danger" : "pass";
  }
  return "pass";
}

/**
 * What the human types back for a command with no dry run (SPEC §5 fallback): the table of a SQL
 * statement, the `of=` of `dd`, the path of `find`, else the last argument that is not an option,
 * else the raw text.
 */
export function targetOf(c: Command): string {
  if (SQL_VERBS.has(c.verb)) {
    const m = TABLE.exec(c.raw);
    if (m?.[1]) return m[1];
  }
  const of = c.verb === "dd" ? c.argv.find((a) => a.startsWith("of=")) : undefined;
  if (of) return of.slice(3);
  if (c.verb === "find" && c.argv[1] && !c.argv[1].startsWith("-")) return c.argv[1];
  const words = c.argv.slice(1).filter((a) => !a.startsWith("-") && !["{}", ";", "+"].includes(a) && a !== c.sub);
  return words.at(-1) ?? c.raw;
}
