import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findDryRun, git, readOnlyGit } from "./index.ts";

const dir = mkdtempSync(join(tmpdir(), "nar-exec-"));
execFileSync("git", ["init", "-q", "-b", "main", dir]);
execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "one"]);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("git allowlist", () => {
  const refused = [
    ["push", "--force", "origin", "main"],
    ["fetch", "origin"],
    ["reset", "--hard"],
    ["gc"],
    ["update-ref", "refs/heads/x", "HEAD"],
    ["clean", "-f"],
    ["clean", "-fdx"],
    ["clean", "-n", "-f"],
    ["clean", "-d"],
    ["config", "user.email", "x@example.com"],
    ["config", "--unset", "user.email"],
    ["symbolic-ref", "HEAD", "refs/heads/x"],
    ["symbolic-ref", "--delete", "HEAD"],
    ["diff", "--output=/tmp/x"],
    ["log", "--output", "/tmp/x"],
    ["ls-remote", "--upload-pack=touch /tmp/x", "origin"],
    ["branch", "-D", "x"],
    ["stash", "drop"],
    ["checkout", "--", "."],
    ["-c", "core.pager=sh", "log"],
    [],
  ];
  it.each(refused)("refuses git %s", async (...args) => {
    expect(readOnlyGit(args)).toBe(false);
    await expect(git(dir, args)).rejects.toThrow(/read-only allowlist/);
  });

  const allowed = [
    ["rev-parse", "HEAD"],
    ["rev-list", "--count", "HEAD"],
    ["log", "-1"],
    ["clean", "-n", "-d", "-x"],
    ["clean", "-ndx"],
    ["config", "--get", "user.email"],
    ["symbolic-ref", "--short", "HEAD"],
    ["status", "--porcelain=v2"],
  ];
  it.each(allowed)("allows git %s", (...args) => expect(readOnlyGit(args)).toBe(true));
});

describe("git", () => {
  it("runs with -C, resolves exit code and stdout", async () => {
    expect((await git(dir, ["rev-list", "--count", "HEAD"])).stdout.trim()).toBe("1");
    expect((await git(dir, ["rev-parse", "--verify", "-q", "refs/heads/nope"])).code).toBe(1);
  });

  it("rejects when aborted", async () => {
    await expect(git(dir, ["log"], { signal: AbortSignal.abort() })).rejects.toThrow();
  });
});

describe("findDryRun", () => {
  it("lists what -delete would remove and deletes nothing", async () => {
    expect(await findDryRun(dir, [".", "-name", "HEAD", "-path", "*/.git/*", "-delete"])).toContain("./.git/HEAD");
    expect(execFileSync("git", ["-C", dir, "rev-parse", "HEAD"]).length).toBeGreaterThan(0);
  });

  it("refuses -exec and friends, and a find without -delete", async () => {
    await expect(findDryRun(dir, [".", "-exec", "rm", "{}", ";", "-delete"])).rejects.toThrow(/runs or writes/);
    await expect(findDryRun(dir, [".", "-fprint", "/tmp/x", "-delete"])).rejects.toThrow(/runs or writes/);
    await expect(findDryRun(dir, [".", "-name", "x"])).rejects.toThrow(/without -delete/);
  });
});
