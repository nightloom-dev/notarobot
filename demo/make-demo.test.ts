import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterAll, expect, it } from "vitest";
import { CAST, makeDemo } from "./make-demo.ts";

const demo = makeDemo({ now: new Date("2026-12-19T12:00:00Z") });
afterAll(() => rmSync(demo.root, { recursive: true, force: true }));
const git = (...args: string[]) => execFileSync("git", ["-C", demo.shop, ...args], { encoding: "utf8" }).trim();

it("origin/main has Maria's 3 commits the local main lacks; main has 3 of yours", () => {
  expect(git("log", "--format=%ae", "main..origin/main").split("\n")).toEqual(Array(3).fill(CAST.maria.email));
  expect(git("log", "--format=%ae", "origin/main..main").split("\n")).toEqual(Array(3).fill(CAST.you.email));
  expect(git("config", "--get", "user.email")).toBe(CAST.you.email);
  expect(new Set(git("log", "--format=%ae", "origin/main~3").split("\n"))).toEqual(new Set([CAST.dev.email, CAST.maria.email]));
});

it("has the shop database, the fake .env and untracked and ignored files", () => {
  const db = new DatabaseSync(demo.db, { readOnly: true });
  expect(db.prepare("SELECT count(*) AS n FROM customers").get()).toEqual({ n: 1284 });
  db.close();
  expect(existsSync(`${demo.pkg}/.env`)).toBe(true);
  const status = git("status", "--porcelain", "--ignored");
  expect(status).toContain("!! packages/receipt-kit/.env");
  expect(status).toContain("?? src/legacy/migration-notes.md");
  expect(status).toMatch(/^ ?M src\/legacy\/old-checkout\.js$/m);
  expect(status).toContain("!! src/legacy/prices.cache");
  expect(git("rev-list", "--count", "spike/coupons", "--not", "main", "origin/main")).toBe("2");
});
