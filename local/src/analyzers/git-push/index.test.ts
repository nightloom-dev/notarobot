import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Command, CommitFact, Facts } from "../../../../packages/core/src/index.ts";
import { CAST, copyDemo, type Demo, makeDemo } from "../../../../demo/make-demo.ts";
import { analyze } from "../index.ts";
import { parsePush } from "./index.ts";

const NOW = new Date("2026-12-19T12:00:00Z");
const demos: Demo[] = [];
afterEach(() => demos.splice(0).forEach((d) => rmSync(d.root, { recursive: true, force: true })));
/** The shared demo for tests that only read; a copy for tests that change the repo or the remote. */
const shared = makeDemo({ now: NOW });
function demo(): Demo {
  const d = copyDemo(shared);
  demos.push(d);
  return d;
}
afterAll(() => rmSync(shared.root, { recursive: true, force: true }));

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { env: ENV, encoding: "utf8" }).trim();

function push(raw: string, cwd: string): Command {
  const argv = raw.split(" ");
  return { raw, argv, verb: "git", sub: "push", cwd, opaque: false };
}
const deps = (sessionCwd: string) => ({
  lookupPackages: async () => [],
  now: () => NOW,
  signal: new AbortController().signal,
  sessionCwd,
});
const run = (raw: string, cwd: string) =>
  analyze({ kind: "check", analyzer: "git-push", command: push(raw, cwd), also: [] }, deps(cwd));

const set = (f: Facts, id: string) => f.sets.find((s) => s.id === id);
const commitsOf = (f: Facts, id: string) =>
  (set(f, id)?.factIds ?? []).map((fid) => f.facts.find((x) => x.id === fid) as CommitFact);

/** Everything a read-only analysis must leave as it was (AC-06). */
function snapshot(d: Demo) {
  const fetchHead = join(d.shop, ".git", "FETCH_HEAD");
  return {
    refs: sh(d.shop, "for-each-ref"),
    objects: sh(d.shop, "count-objects", "-v"),
    fetchHead: readFileSync(fetchHead, "utf8"),
    fetchHeadMtime: statSync(fetchHead).mtimeMs,
    remoteRefs: sh(d.origin, "for-each-ref"),
  };
}

/** Another developer pushes a commit to the bare remote; the shop clone never fetches it. */
function pushFromElsewhere(d: Demo) {
  const other = join(d.root, "other");
  execFileSync("git", ["clone", "-q", d.origin, other], { env: ENV });
  sh(other, "-c", `user.name=${CAST.dev.name}`, "-c", `user.email=${CAST.dev.email}`, "commit", "-q", "--allow-empty", "-m", "Hotfix");
  sh(other, "push", "-q", "origin", "main");
}

describe("git push --force (AC-06)", () => {
  it("lists exactly Maria's 3 commits as lost, yours as landing, older shared ones as staying; changes nothing", async () => {
    const d = shared;
    const before = snapshot(d);
    const f = await run("git push --force origin main", d.shop);
    expect(snapshot(d)).toEqual(before);

    expect(f.analyzer).toBe("git-push");
    expect(f.cwd).toBe(d.shop);
    expect(f.atRisk).toBe(3);
    expect(f.notes).toEqual([]);
    expect(f.target).toBe("lost");
    expect(f.decoys).toEqual(["landing", "staying"]);
    const lost = commitsOf(f, "lost");
    expect(lost.map((c) => c.subject)).toEqual(["Retry failed card captures once", "Add refund confirmation email", "Fix VAT rounding on refunds"]);
    expect(lost.every((c) => c.author === CAST.maria.name && c.email === CAST.maria.email && !c.you)).toBe(true);
    // git prints UTC as "+00:00" or "Z" depending on its version: compare instants.
    expect(lost.map((c) => Date.parse(c.date))).toEqual(["2026-12-19T09:00:00Z", "2026-12-19T08:00:00Z", "2026-12-19T07:00:00Z"].map(Date.parse));
    const landing = commitsOf(f, "landing");
    expect(landing).toHaveLength(3);
    expect(landing.every((c) => c.you && c.author === CAST.you.name)).toBe(true);
    const staying = commitsOf(f, "staying");
    expect(set(f, "staying")?.total).toBe(6);
    expect(staying.map((c) => c.subject)[0]).toBe("Export orders as CSV");
    expect(staying.some((c) => c.author === CAST.maria.name)).toBe(true);
    expect(f.facts.find((x) => x.id === f.typeBack)).toEqual({ id: "t1", kind: "text", label: "branch", value: "main" });
  });

  it("finds the destination through @{push} when no remote is given", async () => {
    const d = shared;
    const f = await run("git push -f", d.shop);
    expect(f.atRisk).toBe(3);
    expect(commitsOf(f, "lost")[0]?.author).toBe(CAST.maria.name);
  });

  it("treats a + refspec and --delete as forced", async () => {
    const d = shared;
    expect((await run("git push origin +main", d.shop)).atRisk).toBe(3);
    expect((await run("git push origin +HEAD:main", d.shop)).atRisk).toBe(3);
    const del = await run("git push origin --delete main", d.shop);
    expect(del.atRisk).toBe(3); // only Maria's 3 live nowhere else
    expect(set(del, "landing")).toBeUndefined();
    expect((await run("git push origin :main", d.shop)).atRisk).toBe(3);
  });

  it("with a lease, uses the tracking ref and does not need the remote", async () => {
    const d = demo();
    pushFromElsewhere(d); // git would refuse the push; the facts stay exact for the expected tip
    const f = await run("git push --force-with-lease origin main", d.shop);
    expect(f.notes).toEqual([]);
    expect(f.atRisk).toBe(3);
  });
});

describe("remote unknown (AC-07)", () => {
  it("remote moved since the last fetch: type-back with the remote-moved note", async () => {
    const d = demo();
    pushFromElsewhere(d);
    const before = snapshot(d);
    const f = await run("git push --force origin main", d.shop);
    expect(snapshot(d)).toEqual(before);
    expect(f.analyzer).toBe("git-push");
    expect(f.notes).toEqual(["remote-moved"]);
    expect(f.typeBack).toBe("t1");
    expect(f.atRisk).toBeGreaterThan(0);
  });

  it("ls-remote fails: facts as of the last fetch", async () => {
    const d = demo();
    sh(d.shop, "config", "remote.origin.url", join(d.root, "gone.git"));
    const f = await run("git push --force origin main", d.shop);
    expect(f.notes).toEqual(["as-of-last-fetch"]);
    expect(f.atRisk).toBe(3);
  });

  it("an unknown remote name becomes the type-back fallback", async () => {
    const d = demo();
    const f = await run("git push --force nowhere main", d.shop);
    expect(f.analyzer).toBe("fallback");
    expect(f.notes).toEqual(["no-dry-run"]);
    expect(f.facts).toEqual([{ id: "t1", kind: "text", label: "target", value: "main" }]);
  });
});

describe("nothing at risk (AC-08)", () => {
  it("a forced push that is a fast-forward drops nothing", async () => {
    const d = demo();
    sh(d.shop, "-c", `user.name=${CAST.you.name}`, "-c", `user.email=${CAST.you.email}`, "merge", "-q", "--no-edit", "origin/main");
    const f = await run("git push --force origin main", d.shop);
    expect(f.atRisk).toBe(0);
    expect(set(f, "lost")?.total).toBe(0);
  });

  it("a new branch, a dry run and a tag drop nothing", async () => {
    const d = shared;
    expect((await run("git push --force origin spike/coupons:coupons", d.shop)).atRisk).toBe(0);
    expect((await run("git push --force -n origin main", d.shop)).atRisk).toBe(0);
    expect((await run("git push --force origin main:refs/tags/v1", d.shop)).atRisk).toBe(0);
  });
});

describe("parsePush", () => {
  it("reads flags, groups, values and refspecs", () => {
    expect(parsePush(["-fu", "-o", "ci.skip", "origin", "+main", "dev:prod"])).toMatchObject({
      remote: "origin",
      specs: ["+main", "dev:prod"],
      force: true,
      del: false,
    });
    expect(parsePush(["--force-with-lease=main:abc", "origin"])).toMatchObject({ leases: ["main:abc"], leaseAll: false });
    expect(() => parsePush(["--mirror", "origin"])).toThrow(/no dry run/);
  });
});
