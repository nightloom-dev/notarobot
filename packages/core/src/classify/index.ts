import type { Classified, ClassifyEnv, Command } from "../command.ts";
import { parseItems, resolve, type Item } from "../parse/index.ts";
import { DANGER, rule, targetOf } from "./rules.ts";

export { targetOf } from "./rules.ts";

const SETTINGS = /\.claude\/settings(?:\.local)?\.json|managed-settings\.json/;
const BIN = /(?:^|\/)notarobot\.mjs$|\/bin\/notarobot$/;

/** Why the text talks to the captcha itself (SPEC §3 tamper row), or null. */
function tamper(text: string, items: Item[], env: ClassifyEnv): string | null {
  if (new RegExp(`(?<![\\d.])${env.port}(?!\\d)`).test(text)) return `mentions the daemon port ${env.port}`;
  const config = (p: string) => env.configDir !== "" && (p === env.configDir || p.startsWith(env.configDir + "/"));
  if (text.includes(".config/notarobot") || config(env.configDir) && text.includes(env.configDir) || /XDG_CONFIG_HOME\}?\/notarobot/.test(text)) {
    return "touches the notarobot config dir";
  }
  if (SETTINGS.test(text)) return "touches Claude Code settings";
  for (const { c, redirs } of items) {
    if (c.verb === "notarobot" || c.argv.some((a) => BIN.test(a)) || (/^(?:npx|bunx|pnpx)$/.test(c.verb) && c.argv[1] === "notarobot")) {
      return "runs the notarobot bin";
    }
    if (c.cwd && config(c.cwd)) return "touches the notarobot config dir";
    for (const w of [...c.argv.slice(1), ...redirs]) {
      const p = w.startsWith("-") ? null : resolve(c.cwd, w);
      if (p && config(p)) return "touches the notarobot config dir";
      if (p && SETTINGS.test(p)) return "touches Claude Code settings";
    }
  }
  return null;
}

/**
 * Classifies a whole Bash command (SPEC §5 triggers, §6). Tamper wins over everything; otherwise the
 * first risky sub-command is the one analysed. A risky command whose arguments hold an expansion
 * (`$DIR`), whose input is opaque, or whose cwd is unknown (`cd "$DIR"`) is `unknown-danger`. If
 * parsing fails and the text holds a danger word, the result is `unknown-danger` too: parsing never
 * fails open. Never throws.
 */
export function classify(text: string, cwd: string, env: ClassifyEnv): Classified {
  try {
    return run(text, cwd, env);
  } catch {
    return DANGER.test(text) ? danger(raw(text, cwd), []) : { kind: "pass" };
  }
}

const raw = (text: string, cwd: string): Command => ({ raw: text.trim(), argv: [], verb: "", cwd, opaque: true });
const danger = (command: Command, also: string[]): Classified => ({
  kind: "unknown-danger",
  command,
  target: targetOf(command),
  also,
});

function run(text: string, cwd: string, env: ClassifyEnv): Classified {
  const { items, broken } = parseItems(text, cwd, env.home);
  const why = tamper(text, items, env);
  if (why) return { kind: "tamper", why };
  for (let n = 0; n < items.length; n++) {
    const r = rule(items[n]!, text);
    if (r === "pass") continue;
    let it = items[n]!;
    // `curl … | sh`: the download is what the human confirms.
    if (r === "fallback" && it.upstream.length) it = items.slice(0, n).findLast((x) => /^(?:curl|wget)$/.test(x.c.verb)) ?? it;
    const also = items.filter((x) => x !== it).map((x) => x.c.raw);
    if (r === "danger" || it.c.opaque || it.c.cwd === null) return danger(it.c, also);
    return { kind: "check", analyzer: r, command: it.c, also };
  }
  if (broken && DANGER.test(text)) {
    const last = items.at(-1);
    return danger(last?.c ?? raw(text, cwd), items.slice(0, -1).map((x) => x.c.raw));
  }
  return { kind: "pass" };
}
