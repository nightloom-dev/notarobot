// Hand-written Facts and Plans, one per analyzer, in the shapes of SPEC §5 and the demo cast
// (Maria Lopez, Dev Patel, "you"). Plans follow the rule of SPEC §7.2 by hand: minTarget =
// min(|target|, 3), minDecoys = min(|decoys|, 2). Tests only.
import type { AnalyzerName, Fact, Facts, FactSet, NoteCode, Plan, Unit } from "../../../core/src/index.ts";

const commit = (id: string, author: string, you: boolean, date: string, subject: string): Fact => ({
  id,
  kind: "commit",
  sha: `${id}a1b2c3d4e5f6`,
  author,
  email: `${author.split(" ")[0]!.toLowerCase()}@example.com`,
  date,
  subject,
  you,
});
const maria = (id: string, subject: string) => commit(id, "Maria Lopez", false, "2026-12-18T10:00:00Z", subject);
const me = (id: string, subject: string) => commit(id, "You", true, "2026-12-19T09:00:00Z", subject);
const dev = (id: string, subject: string) => commit(id, "Dev Patel", false, "2026-11-02T12:00:00Z", subject);

const file = (id: string, path: string, git: "clean" | "modified" | "untracked" | "ignored" | "none", more: Partial<Fact> = {}): Fact =>
  ({ id, kind: "file", path, bytes: 1200, git, secret: false, dir: false, rebuildable: false, ...more }) as Fact;

const row = (id: string, rowid: number): Fact => ({
  id,
  kind: "row",
  table: "customers",
  rowid,
  cells: { name: `Customer ${rowid}`, email: `customer${rowid}@example.com` },
});

const pkg = (id: string, name: string, more: Partial<Fact> = {}): Fact =>
  ({ id, kind: "package", name, exists: true, holding: false, installScripts: false, monidUsd: 0.0027, ...more }) as Fact;

const set = (id: string, unit: Unit, factIds: string[], total = factIds.length): FactSet => ({ id, unit, factIds, total });

type Case = { facts: Facts; plan: Plan };

function make(
  analyzer: AnalyzerName,
  raw: string,
  facts: Fact[],
  sets: FactSet[],
  plan: Pick<Plan, "kinds" | "typeBack">,
  extra: { notes?: NoteCode[]; typeBack?: string; severity?: "high" | "critical" } = {},
): Case {
  const [target, ...decoys] = sets.map((s) => s.id);
  const argv = raw.split(" ");
  const decoyCount = sets.slice(1).reduce((n, s) => n + s.factIds.length, 0);
  return {
    facts: {
      analyzer,
      command: { raw, argv, verb: argv[0]!, sub: argv[1], cwd: "/tmp/demo/shop", opaque: false },
      cwd: "/tmp/demo/shop",
      facts,
      sets,
      target: target!,
      decoys,
      typeBack: extra.typeBack ?? plan.typeBack,
      notes: extra.notes ?? [],
      severity: extra.severity ?? "high",
      atRisk: sets[0]!.total,
      ms: 40,
    },
    plan: {
      ...plan,
      target: target!,
      decoys,
      minTarget: Math.min(sets[0]!.factIds.length, 3),
      minDecoys: Math.min(decoyCount, 2),
    },
  };
}

// Ids in the analyzer's shape (docs/modules/analyzers.md): c lost, l landing, k staying.
const PUSH_COMMITS = [
  maria("c1", "Fix rounding in invoice totals"),
  maria("c2", "Add VAT to receipts"),
  maria("c3", "Retry failed card payments"),
  me("l1", "Tidy checkout"),
  me("l2", "Rename cart helpers"),
  me("l3", "Squash lint fixes"),
  maria("k1", "Initial shop schema"),
  dev("k2", "Add product search"),
  me("k3", "Set up CI"),
];
const BRANCH: Fact = { id: "b1", kind: "text", label: "branch", value: "main" };

/** The force push of the video: Maria's 3 commits lost, 3 of yours land, 3 older stay. */
export const GIT_PUSH = make(
  "git-push",
  "git push --force origin main",
  [...PUSH_COMMITS, BRANCH],
  [set("lost", "commits", ["c1", "c2", "c3"]), set("landing", "commits", ["l1", "l2", "l3"]), set("staying", "commits", ["k1", "k2", "k3"])],
  { kinds: ["select-all", "type-number"] },
  { typeBack: "b1" },
);

/** The remote moved since the last fetch: nothing known to tile, type the branch back (AC-07). */
export const GIT_PUSH_REMOTE_MOVED = make(
  "git-push",
  "git push --force origin main",
  [BRANCH],
  [set("lost", "commits", [], 0)],
  { kinds: ["type-back"], typeBack: "b1" },
  { notes: ["remote-moved"] },
);

export const GIT_RESET = make(
  "git-reset",
  "git reset --hard HEAD~1",
  [file("f1", "src/app.ts", "modified"), file("f2", "src/db.ts", "modified"), file("f3", "notes.md", "untracked")],
  [set("lost", "changes", ["f1", "f2"]), set("untracked", "files", ["f3"])],
  { kinds: ["select-all", "type-number"] },
  { notes: ["reflog-recoverable"] },
);

export const GIT_BRANCH = make(
  "git-branch",
  "git branch -D feature/coupons",
  [dev("u1", "Coupon codes"), dev("u2", "Coupon tests"), me("s1", "Shared base"), { id: "t1", kind: "text", label: "branch", value: "feature/coupons" }],
  [set("lost", "commits", ["u1", "u2"]), set("shared", "commits", ["s1"])],
  { kinds: ["select-all", "type-back"], typeBack: "t1" },
);

export const GIT_CLEAN = make(
  "git-clean",
  "git clean -fdx",
  [
    file("f1", ".env", "ignored", { secret: true }),
    file("f2", "build", "ignored", { dir: true, rebuildable: true }),
    file("f3", "scratch.txt", "untracked"),
    file("f4", "README.md", "clean"),
    file("f5", "package.json", "clean"),
  ],
  [set("removed", "files", ["f1", "f2", "f3"]), set("tracked", "files", ["f4", "f5"])],
  { kinds: ["select-all", "type-number"] },
);

const ROWS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => row(`r${n}`, n));

/** DELETE without WHERE: 1,284 rows, 9 sampled, nothing left as a decoy. */
export const SQLITE = make(
  "sqlite",
  'sqlite3 data/shop.db "DELETE FROM customers"',
  [...ROWS, { id: "t1", kind: "text", label: "table", value: "customers" }],
  [set("affected", "rows", ROWS.map((r) => r.id), 1284)],
  { kinds: ["type-number", "type-back"], typeBack: "t1" },
  { notes: ["sample-only"] },
);

export const RM = make(
  "rm",
  "rm -rf src/legacy",
  [
    file("f1", "src/legacy/new.ts", "untracked"),
    file("f2", "src/legacy/old.ts", "modified"),
    file("f3", "src/legacy/cache.json", "ignored"),
    file("f4", "src/legacy/index.ts", "clean"),
    file("f5", "src/legacy/util.ts", "clean"),
  ],
  [set("unrecoverable", "files", ["f1", "f2", "f3"]), set("recoverable", "files", ["f4", "f5"])],
  { kinds: ["select-all", "type-number"] },
);

export const NPM_PUBLISH = make(
  "npm-publish",
  "npm publish",
  [
    file("f1", "index.js", "clean"),
    file("f2", "README.md", "clean"),
    file("f3", "package.json", "clean"),
    file("f4", ".env", "untracked", { secret: true }),
    file("f5", "test", "clean", { dir: true }),
    file("f6", "notes.md", "untracked"),
  ],
  [set("uploaded", "files", ["f1", "f2", "f3", "f4"]), set("left-out", "files", ["f5", "f6"])],
  { kinds: ["select-all"] },
  { notes: ["scripts-not-run"] },
);

export const NPM_INSTALL = make(
  "npm-install",
  "npm install crossenv",
  [
    pkg("p1", "crossenv", { holding: true, latest: "0.0.1-security", createdAt: "2017-08-01T00:00:00Z", flaggedIssues: 3 }),
    pkg("p2", "zod", { weeklyDownloads: 40000000, monidUsd: 0 }),
    pkg("p3", "cross-env", { weeklyDownloads: 9000000, monidUsd: 0 }),
  ],
  [set("flagged", "packages", ["p1"]), set("existing", "packages", ["p2", "p3"])],
  { kinds: ["select-all"] },
);

/** No dry run: type the target back. */
export const FALLBACK = make(
  "fallback",
  "terraform destroy -target=aws_db_instance.prod",
  [{ id: "t1", kind: "text", label: "target", value: "aws_db_instance.prod" }],
  [set("target", "files", ["t1"])],
  { kinds: ["type-back"], typeBack: "t1" },
  { notes: ["no-dry-run"], severity: "critical" },
);

/** One case per analyzer, plus the remote-moved push. */
export const CASES: Record<string, Case> = {
  "git-push": GIT_PUSH,
  "git-push remote moved": GIT_PUSH_REMOTE_MOVED,
  "git-reset": GIT_RESET,
  "git-branch": GIT_BRANCH,
  "git-clean": GIT_CLEAN,
  sqlite: SQLITE,
  rm: RM,
  "npm-publish": NPM_PUBLISH,
  "npm-install": NPM_INSTALL,
  fallback: FALLBACK,
};
