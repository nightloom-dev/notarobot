import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import type { RowFact, TableFact } from "../../../../packages/core/src/index.ts";
import { factsOf, run, setOf, useDemo } from "../fixtures/kit.ts";
import { parseSqlite3 } from "./index.ts";

const { shared, fresh } = useDemo();
// A temp dir of this file's own, so copies made by other test files running at the same time do not count.
const own = mkdtempSync(join(tmpdir(), "nar-sqlite-test-"));
process.env.TMPDIR = own;
afterAll(() => rmSync(own, { recursive: true, force: true }));
const sql = (q: string, cwd = shared.shop) => run("sqlite", ["sqlite3", "data/shop.db", q], cwd);
const copies = () => readdirSync(tmpdir()).filter((n) => n.startsWith("notarobot-sqlite-"));

describe("sqlite (AC-10)", () => {
  it("DELETE without WHERE: 1,284 rows with 9 samples; the source is untouched; no copy is left", async () => {
    const bytes = readFileSync(shared.db);
    const mtime = statSync(shared.db).mtimeMs;
    const f = await sql("DELETE FROM customers");
    expect(readFileSync(shared.db).equals(bytes)).toBe(true);
    expect(statSync(shared.db).mtimeMs).toBe(mtime);
    expect(copies()).toEqual([]);

    expect(f.analyzer).toBe("sqlite");
    expect(f.atRisk).toBe(1284);
    expect(setOf(f, "affected")).toMatchObject({ unit: "rows", total: 1284 });
    const rows = factsOf(f, "affected") as RowFact[];
    expect(rows).toHaveLength(9);
    expect(rows[0]).toMatchObject({ table: "customers", rowid: 1, cells: { name: "Liam Rossi", email: "liam.rossi.1@example.com", city: "Lyon", created_at: expect.any(String) } });
    expect(f.decoys).toEqual([]); // nothing of the table survives
    expect(f.facts.find((x) => x.id === f.typeBack)).toMatchObject({ label: "table", value: "customers" });
  });

  it("DELETE … WHERE id IN (1,2,3) gives 3, with untouched rows as decoys", async () => {
    const f = await sql("DELETE FROM customers WHERE id IN (1,2,3)");
    expect(f.atRisk).toBe(3);
    expect((factsOf(f, "affected") as RowFact[]).map((r) => r.rowid)).toEqual([1, 2, 3]);
    expect(f.decoys).toEqual(["untouched"]);
    expect(setOf(f, "untouched")?.total).toBe(1281);
    expect((factsOf(f, "untouched") as RowFact[])[0]?.rowid).toBe(4);
  });

  it("UPDATE counts the changed rows; untouched rows only while every changed row was recorded", async () => {
    const few = await sql("UPDATE orders SET status = 'void' WHERE id <= 5");
    expect(few.atRisk).toBe(5);
    expect(setOf(few, "untouched")?.total).toBe(3912);
    const db = new DatabaseSync(shared.db, { readOnly: true });
    const n = Number((db.prepare("SELECT count(*) AS n FROM orders WHERE status = 'refunded'").get() as { n: number }).n);
    db.close();
    const many = await sql("UPDATE orders SET status = 'void' WHERE status = 'refunded'");
    expect(many.atRisk).toBe(n);
    expect(many.decoys).toEqual([]);
  });

  it("DROP TABLE orders gives the dropped table with its row count", async () => {
    const f = await sql("DROP TABLE orders");
    expect(f.target).toBe("dropped");
    expect(factsOf(f, "dropped") as TableFact[]).toEqual([{ id: "d1", kind: "table", name: "orders", rows: 3917 }]);
    expect(factsOf(f, "kept") as TableFact[]).toEqual([{ id: "k1", kind: "table", name: "customers", rows: 1284 }]);
    expect(f.facts.find((x) => x.id === f.typeBack)).toMatchObject({ value: "orders" });
    expect(f.atRisk).toBe(3917);
  });

  it("nothing matched, a read-only shell or a new file is nothing at risk", async () => {
    expect((await sql("DELETE FROM customers WHERE id = -1")).atRisk).toBe(0);
    expect((await sql("SELECT count(*) FROM customers")).atRisk).toBe(0);
    expect((await sql("ALTER TABLE customers ADD COLUMN vip INTEGER")).atRisk).toBe(0);
    expect((await run("sqlite", ["sqlite3", "-readonly", "data/shop.db", "DELETE FROM customers"], shared.shop)).atRisk).toBe(0);
    expect((await run("sqlite", ["sqlite3", "data/new.db", "DROP TABLE x"], shared.shop)).atRisk).toBe(0);
  });

  it("ATTACH, VACUUM INTO, dot-commands, stdin, DROP COLUMN and failing SQL fall back to type-back; nothing is written", async () => {
    const d = fresh();
    for (const q of [
      `ATTACH '${join(d.root, "x.db")}' AS x; CREATE TABLE x.t(a)`,
      `VACUUM INTO '${join(d.root, "y.db")}'`,
      ".read evil.sql",
      "ALTER TABLE customers DROP COLUMN city",
      "DELETE FROM nope",
    ]) {
      const f = await sql(q, d.shop);
      expect(f.analyzer).toBe("fallback");
      expect(f.notes).toEqual(["no-dry-run"]);
    }
    expect((await run("sqlite", ["sqlite3", "data/shop.db"], d.shop)).analyzer).toBe("fallback");
    expect(readdirSync(d.root).sort()).toEqual(["origin.git", "shop"]);
    expect(copies()).toEqual([]);
  });
});

describe("parseSqlite3", () => {
  it("finds the file and SQL around options", () => {
    expect(parseSqlite3(["sqlite3", "-header", "-separator", "|", "shop.db", "DELETE FROM t", "SELECT 1"])).toEqual({
      file: "shop.db",
      sql: "DELETE FROM t;\nSELECT 1",
      readonly: false,
    });
    expect(() => parseSqlite3(["sqlite3", "-cmd", ".read x", "shop.db"])).toThrow();
  });
});
