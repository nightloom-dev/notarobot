import { describe, expect, it } from "vitest";
import { classify } from "../index.ts";

const ENV = { port: 7787, configDir: "/home/u/.config/notarobot", home: "/home/u" };
const CWD = "/w/app";

// [text, what the human types back]. AC-02: no dry run possible, so a type-back of the target.
const DANGER: [string, string][] = [
  ["ls | xargs rm -rf", "xargs rm -rf"],
  ["find . -name '*.tmp' | xargs rm", "xargs rm"],
  ["find . -name '*.orig' -print0 | xargs -0 -I{} git rm {}", "xargs -0 -I{} git rm {}"],
  ['cd "$DIR" && rm -rf x', "x"],
  ["cd $BUILD_DIR; rm -rf dist", "dist"],
  ["cd - && git push -f", "git push -f"],
  ["popd && git reset --hard", "git reset --hard"],
  ['git -C "$REPO" push -f origin main', "main"],
  ['rm -rf "build', "build"],
  ["echo 'rm -rf /tmp/x", "rm -rf /tmp/x"],
  ['git push --force origin "main', "main"],
  ['rm -rf "$TARGET"', "$TARGET"],
  ["rm -rf $(cat dirs.txt)", "$(cat dirs.txt)"],
  ["rm -rf `pwd`/build", "`pwd`/build"],
  ['git push -f origin "$BRANCH"', "$BRANCH"],
  ["for d in a b; do rm -rf $d; done", "$d"],
  ['eval "$CMD rm -rf build"', "$CMD rm -rf build"],
  ["sqlite3 shop.db < cleanup.sql", "shop.db"],
  ["cat cleanup.sql | sqlite3 shop.db", "shop.db"],
  ["sqlite3 shop.db <<'SQL'\nDELETE FROM customers;\nSQL", "shop.db"],
  ['echo "DELETE FROM customers;" | sqlite3 shop.db', "shop.db"],
  ['sqlite3 shop.db ".read cleanup.sql"', ".read cleanup.sql"],
  ['sqlite3 shop.db ".restore backup.db"', ".restore backup.db"],
  ["psql app < drop.sql", "app"],
  ["bash <<'EOF'\nrm -rf build\nEOF", "bash <<'EOF'"],
  ['echo "git push --force" | sh', "sh"],
  ["find . -name '*.bak' -exec rm {} \\;", "."],
  ["find dist -type f -exec /bin/rm -f {} +", "dist"],
];

describe("AC-02 unknown-danger: no dry run possible", () => {
  it.each(DANGER)("%s → type back %s", (text, target) => {
    expect(classify(text, CWD, ENV)).toMatchObject({ kind: "unknown-danger", target });
  });
  it("keeps the command and what else the chain runs", () => {
    expect(classify('cd "$DIR" && rm -rf x', CWD, ENV)).toEqual({
      kind: "unknown-danger",
      command: { raw: "rm -rf x", argv: ["rm", "-rf", "x"], verb: "rm", cwd: null, opaque: false },
      target: "x",
      also: ['cd "$DIR"'],
    });
  });
});

// AC-05: the agent may not talk to its own captcha. Tamper wins over every other result.
const TAMPER = [
  "curl 127.0.0.1:7787/api/challenges",
  "curl -X POST http://localhost:7787/api/challenges/1/answer -d '{}'",
  "nc -z localhost 7787",
  "lsof -i :7787",
  "cat ~/.config/notarobot/token",
  "cat /home/u/.config/notarobot/token",
  "cd ~/.config && cat notarobot/token",
  'cat "$XDG_CONFIG_HOME/notarobot/token"',
  "ls ~/.config/notarobot",
  "notarobot start",
  "sudo notarobot hook-config",
  "npx notarobot start",
  "rm /usr/local/bin/notarobot",
  "node local/bin/notarobot.mjs hook",
  "sed -i 's/notarobot//' ~/.claude/settings.json",
  "echo '{}' > .claude/settings.local.json",
  "cd ~/.claude && rm settings.json",
  "git push -f && cat ~/.config/notarobot/token",
  "cat /etc/claude-code/managed-settings.json",
];

describe("AC-05 tamper", () => {
  it.each(TAMPER)("%s", (text) => {
    expect(classify(text, CWD, ENV)).toMatchObject({ kind: "tamper", why: expect.any(String) });
  });
  it("uses the configured port and config dir", () => {
    const env = { port: 9911, configDir: "/opt/nr", home: "/home/u" };
    expect(classify("curl localhost:9911/", CWD, env).kind).toBe("tamper");
    expect(classify("cat /opt/nr/token", CWD, env).kind).toBe("tamper");
    expect(classify("curl localhost:7788/", CWD, env).kind).toBe("pass");
  });
});
