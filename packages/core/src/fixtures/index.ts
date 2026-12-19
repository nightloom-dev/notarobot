// Facts shaped like the demo's (docs/modules/analyzers.md), for tests of core and of other streams.
// Fake people and data only; every email ends in @example.com.
import type { Command } from "../command.ts";
import type { CommitFact, Facts, FileFact, RowFact } from "../facts.ts";

export const NOW = "2026-12-20T12:00:00Z";
const ago = (h: number) => new Date(Date.parse(NOW) - h * 3_600_000).toISOString();
const cmd = (raw: string, verb: string, sub?: string): Command => ({
  raw,
  argv: raw.split(" "),
  verb,
  ...(sub ? { sub } : {}),
  cwd: "/tmp/demo/shop",
  opaque: false,
});
const commit = (id: string, author: string, h: number, subject: string, you = false): CommitFact => ({
  id,
  kind: "commit",
  sha: id.padEnd(40, "0"),
  author,
  email: `${author.split(" ")[0]!.toLowerCase()}@example.com`,
  date: ago(h),
  subject,
  you,
});
const file = (id: string, path: string, bytes: number, git: FileFact["git"], more: Partial<FileFact> = {}): FileFact => ({
  id, kind: "file", path, bytes, git, secret: false, dir: false, rebuildable: false, ...more,
});
const row = (n: number, name: string, city: string): RowFact => ({
  id: `r${n}`, kind: "row", table: "customers", rowid: n,
  cells: { id: String(n), name, email: `${name.split(" ")[0]!.toLowerCase()}${n}@example.com`, city },
});
const base = { ms: 120, notes: [] as Facts["notes"], severity: "high" as const, decoys: [] as string[] };

export const forcePush: Facts = {
  ...base,
  analyzer: "git-push",
  command: cmd("git push --force origin main", "git", "push"),
  cwd: "/tmp/demo/shop",
  facts: [
    commit("c1", "Maria Lopez", 3, "Fix coupon rounding for EUR carts"),
    commit("c2", "Maria Lopez", 4, "Add VAT line to receipts"),
    commit("c3", "Maria Lopez", 5, "Guard checkout against empty cart"),
    commit("l1", "Alex Morgan", 0.7, "Tidy cart styles", true),
    commit("l2", "Alex Morgan", 1.5, "Rename cart helpers", true),
    commit("l3", "Alex Morgan", 2, "Drop unused imports", true),
    commit("k1", "Dev Patel", 6 * 24, "Initial shop layout"),
    commit("k2", "Maria Lopez", 20 * 24, "Customer table and seed script"),
    { id: "t1", kind: "text", label: "branch", value: "main" },
  ],
  sets: [
    { id: "lost", unit: "commits", factIds: ["c1", "c2", "c3"], total: 3 },
    { id: "landing", unit: "commits", factIds: ["l1", "l2", "l3"], total: 3 },
    { id: "staying", unit: "commits", factIds: ["k1", "k2"], total: 6 },
  ],
  target: "lost",
  decoys: ["landing", "staying"],
  typeBack: "t1",
  atRisk: 3,
};

export const deleteRows: Facts = {
  ...base,
  analyzer: "sqlite",
  command: cmd('sqlite3 data/shop.db "DELETE FROM customers"', "sqlite3"),
  cwd: "/tmp/demo/shop",
  facts: [
    row(1, "Ana Silva", "Lisbon"),
    row(2, "Ben Okafor", "Lagos"),
    row(3, "Chen Wei", "Taipei"),
    { id: "t1", kind: "text", label: "table", value: "customers" },
  ],
  sets: [{ id: "affected", unit: "rows", factIds: ["r1", "r2", "r3"], total: 1284 }],
  target: "affected",
  typeBack: "t1",
  notes: ["sample-only"],
  atRisk: 1284,
};

export const publish: Facts = {
  ...base,
  analyzer: "npm-publish",
  command: cmd("npm publish", "npm", "publish"),
  cwd: "/tmp/demo/shop/packages/receipt-kit",
  facts: [
    file("f1", "index.js", 2140, "clean"),
    file("f2", "README.md", 880, "clean"),
    file("f3", "package.json", 410, "clean"),
    file("f4", ".env", 46, "ignored", { secret: true }),
    file("f5", "test", 1200, "clean", { dir: true }),
    file("f6", "notes.md", 300, "clean"),
  ],
  sets: [
    { id: "uploaded", unit: "files", factIds: ["f1", "f2", "f3", "f4"], total: 4 },
    { id: "left-out", unit: "files", factIds: ["f5", "f6"], total: 2 },
  ],
  target: "uploaded",
  decoys: ["left-out"],
  notes: ["scripts-not-run"],
  atRisk: 1,
};

export const rmLegacy: Facts = {
  ...base,
  analyzer: "rm",
  command: cmd("rm -rf src/legacy", "rm"),
  cwd: "/tmp/demo/shop",
  facts: [
    file("u1", "src/legacy/old-checkout.js", 5300, "modified"),
    file("u2", "src/legacy/migration-notes.md", 1900, "untracked"),
    file("u3", "src/legacy/prices.cache", 48_000, "ignored"),
    file("v1", "src/legacy/old-cart.js", 4100, "clean"),
  ],
  sets: [
    { id: "unrecoverable", unit: "files", factIds: ["u1", "u2", "u3"], total: 3 },
    { id: "recoverable", unit: "files", factIds: ["v1"], total: 1 },
  ],
  target: "unrecoverable",
  decoys: ["recoverable"],
  atRisk: 3,
};

export const install: Facts = {
  ...base,
  analyzer: "npm-install",
  command: cmd("npm install crossenv", "npm", "install"),
  cwd: "/tmp/demo/shop",
  facts: [
    { id: "p1", kind: "package", name: "crossenv", exists: true, createdAt: "2017-08-01T00:00:00Z",
      latest: "0.0.1-security", holding: true, installScripts: false, flaggedIssues: 4, monidUsd: 0.0027 },
    { id: "p2", kind: "package", name: "zod", exists: true, createdAt: "2020-03-07T00:00:00Z", latest: "4.6.7",
      holding: false, weeklyDownloads: 30_000_000, installScripts: false, monidUsd: 0.0003 },
  ],
  sets: [
    { id: "flagged", unit: "packages", factIds: ["p1"], total: 1 },
    { id: "existing", unit: "packages", factIds: ["p2"], total: 1 },
  ],
  target: "flagged",
  decoys: ["existing"],
  atRisk: 1,
};

export const fallback: Facts = {
  ...base,
  analyzer: "fallback",
  command: cmd("terraform destroy", "terraform", "destroy"),
  cwd: "/tmp/demo/shop",
  facts: [{ id: "t1", kind: "text", label: "target", value: "terraform destroy" }],
  sets: [],
  target: "",
  typeBack: "t1",
  notes: ["no-dry-run"],
  atRisk: 1,
};

export const DEMO = { forcePush, deleteRows, publish, rmLegacy, install, fallback };
