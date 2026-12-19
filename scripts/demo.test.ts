// scripts/demo: the demo repo gets the hooks of `notarobot hook-config`, and they stay out of git.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "notarobot-demo-script-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("builds the demo repo with both hooks in its project settings", () => {
  const script = fileURLToPath(new URL("./demo", import.meta.url));
  const out = execFileSync("bash", [script, dir], { encoding: "utf8" });
  const repo = /^ {2}repo +(\S+)$/m.exec(out)![1]!;
  const settings = JSON.parse(readFileSync(join(repo, ".claude", "settings.json"), "utf8"));
  expect(settings.hooks.PreToolUse.map((h: { matcher: string }) => h.matcher)).toEqual(["Bash", "Read|Grep|Edit|Write|WebFetch"]);
  expect(execFileSync("git", ["-C", repo, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" })).not.toContain(".claude");
  expect(out).toContain("notarobot start");
}, 60_000);
