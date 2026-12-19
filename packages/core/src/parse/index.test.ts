import { describe, expect, it } from "vitest";
import type { Command } from "../command.ts";
import { parse } from "../index.ts";

const CWD = "/w/app";
const HOME = "/home/u";
const pick = (cs: Command[]) => cs.map((c) => ({ argv: c.argv, cwd: c.cwd, opaque: c.opaque }));
const ok = (argv: string[], cwd: string | null = CWD) => ({ argv, cwd, opaque: false });
const opaque = (argv: string[], cwd: string | null = CWD) => ({ argv, cwd, opaque: true });

// [text, the simple commands it splits into, in run order]
const ROWS: [string, ReturnType<typeof ok>[]][] = [
  ["ls", [ok(["ls"])]],
  ["echo 'a b' \"c d\" e\\ f", [ok(["echo", "a b", "c d", "e f"])]],
  ['echo "it\'s" \'say "hi"\'', [ok(["echo", "it's", 'say "hi"'])]],
  ['echo "a\\"b\\\\c\\$d"', [ok(["echo", 'a"b\\c$d'])]],
  ["echo $'a\\tb\\x41'", [ok(["echo", "a\tbA"])]],
  ["a && b || c; d & e | f |& g", [ok(["a"]), ok(["b"]), ok(["c"]), ok(["d"]), ok(["e"]), ok(["f"]), ok(["g"])]],
  ["a\nb\n\nc", [ok(["a"]), ok(["b"]), ok(["c"])]],
  ["echo $(git rev-parse HEAD) done", [ok(["git", "rev-parse", "HEAD"]), opaque(["echo", "$(git rev-parse HEAD)", "done"])]],
  ["echo `date`", [ok(["date"]), opaque(["echo", "`date`"])]],
  ['echo "$(rm -rf x)"', [ok(["rm", "-rf", "x"]), opaque(["echo", "$(rm -rf x)"])]],
  ["echo $(echo $(pwd))", [ok(["pwd"]), opaque(["echo", "$(pwd)"]), opaque(["echo", "$(echo $(pwd))"])]],
  ["FOO=1 BAR='x y' make", [ok(["make"])]],
  ["FOO=1", []],
  ["env -i PATH=/bin FOO=1 ls", [ok(["ls"])]],
  ["env -u HOME -C /tmp ls", [ok(["ls"], "/tmp")]],
  ["sudo -u root -E -- rm x", [ok(["rm", "x"])]],
  ["sudo -Eu root rm x", [ok(["rm", "x"])]],
  ["nice -n 10 ionice -c 3 make", [ok(["make"])]],
  ["nice -10 make", [ok(["make"])]],
  ["timeout --signal=KILL -k 5 30s make", [ok(["make"])]],
  ["command -v git", [ok(["command", "-v", "git"])]],
  ["/usr/bin/git status", [ok(["/usr/bin/git", "status"])]],
  ["\\rm -r x", [ok(["rm", "-r", "x"])]],
  ["xargs -0 -n 1 -I {} rm {}", [opaque(["rm", "{}"])]],
  ["bash -c 'cd /srv && ls' && pwd", [ok(["cd", "/srv"]), ok(["ls"], "/srv"), ok(["pwd"])]],
  ["bash -euo pipefail -c 'ls'", [ok(["ls"])]],
  ['bash -c "$SCRIPT"', [opaque(["bash", "-c", "$SCRIPT"])]],
  ["su - deploy -c 'make deploy'", [ok(["make", "deploy"])]],
  ["eval 'ls -la'", [ok(["ls", "-la"])]],
  ["cd sub && ls; cd .. && ls", [ok(["cd", "sub"]), ok(["ls"], "/w/app/sub"), ok(["cd", ".."], "/w/app/sub"), ok(["ls"])]],
  ["(cd /tmp && ls); ls", [ok(["cd", "/tmp"]), ok(["ls"], "/tmp"), ok(["ls"])]],
  ["cd ~/x && ls", [ok(["cd", "/home/u/x"]), ok(["ls"], "/home/u/x")]],
  ["cd $HOME/x && ls", [ok(["cd", "/home/u/x"]), ok(["ls"], "/home/u/x")]],
  ['cd "$D" && ls', [opaque(["cd", "$D"]), ok(["ls"], null)]],
  ["pushd lib && ls && popd && ls", [ok(["pushd", "lib"]), ok(["ls"], "/w/app/lib"), ok(["popd"], "/w/app/lib"), ok(["ls"], null)]],
  ["git -C ../x -c a=b status", [ok(["git", "-c", "a=b", "status"], "/w/x")]],
  ["git --git-dir=/tmp/x.git log", [ok(["git", "--git-dir=/tmp/x.git", "log"], null)]],
  ["npm --prefix=pkg publish", [ok(["npm", "publish"], "/w/app/pkg")]],
  ["yarn --cwd web add zod", [ok(["yarn", "add", "zod"], "/w/app/web")]],
  ["cat <<EOF > out.txt\nrm -rf /\nEOF\nls", [opaque(["cat"]), ok(["ls"])]],
  ["cat <<-'X'\n\trm -rf /\n\tX\nls", [opaque(["cat"]), ok(["ls"])]],
  ["grep x <<< 'rm -rf /'", [opaque(["grep", "x"])]],
  ["sort < in.txt > out.txt 2>&1", [opaque(["sort"])]],
  ["make > /dev/null 2>&1 < /dev/null", [ok(["make"])]],
  ["diff <(ls a) <(ls b)", [ok(["ls", "a"]), ok(["ls", "b"]), opaque(["diff", "<(ls a)", "<(ls b)"])]],
  ["echo $((2 * 3))", [opaque(["echo", "$((2 * 3))"])]],
  ["ls # rm -rf /", [ok(["ls"])]],
  ["echo a#b", [ok(["echo", "a#b"])]],
  ["ls \\\n -la", [ok(["ls", "-la"])]],
  ["if true; then rm -rf x; fi", [ok(["true"]), ok(["rm", "-rf", "x"])]],
  ['while read f; do rm "$f"; done', [ok(["read", "f"]), opaque(["rm", "$f"])]],
  ["f() { rm -rf x; }; f", [ok(["f"]), ok(["rm", "-rf", "x"]), ok(["f"])]],
  ["! git diff --quiet", [ok(["git", "diff", "--quiet"])]],
  ['echo "unterminated', [opaque(["echo", "unterminated"])]],
  ["echo $(ls", [opaque(["echo", "$(ls"])]],
];

describe("parse", () => {
  it.each(ROWS)("%s", (text, want) => {
    expect(pick(parse(text, CWD, HOME))).toEqual(want);
  });

  it("keeps each sub-command's own raw text, wrappers included", () => {
    expect(parse("cd repo && GIT_X=1 sudo -E git push -f  ;  echo hi", CWD).map((c) => c.raw)).toEqual([
      "cd repo",
      "GIT_X=1 sudo -E git push -f",
      "echo hi",
    ]);
  });

  it("finds the subcommand past global options", () => {
    const sub = (t: string) => parse(t, CWD)[0]?.sub;
    expect(sub("git -c x=y --no-pager push -f")).toBe("push");
    expect(sub("kubectl -n prod delete pod x")).toBe("delete");
    expect(sub("npm -w web install zod")).toBe("install");
    expect(sub("rm -rf x")).toBeUndefined();
  });

  it("leaves ~ alone without a home", () => {
    expect(parse("rm -rf ~/x", CWD)[0]?.argv).toEqual(["rm", "-rf", "~/x"]);
    expect(parse("cd ~/x && ls", CWD)[1]?.cwd).toBeNull();
  });

  it("skips a heredoc body inside $( ) even with quotes and parens in it", () => {
    const text = "git commit -m \"$(cat <<'EOF'\nIt's (not) \"done\"; rm -rf /\nEOF\n)\" && git push";
    expect(parse(text, CWD).map((c) => c.verb)).toEqual(["cat", "git", "git"]);
  });
});
