// Runs on a worker thread (see worker.ts): copies the database through a read-only connection, then
// on the copy records with temp triggers the rows each DELETE or UPDATE touches, runs the SQL and reads
// what changed. ATTACH and DETACH are denied, so nothing is written outside the copy.
import { backup, constants, DatabaseSync } from "node:sqlite";
import type { RowFact, TableFact } from "../../../../packages/core/src/index.ts";
import type { Body } from "../index.ts";

const NOTHING: Body = { facts: [], sets: [], target: "affected", decoys: [], notes: [], severity: "high", atRisk: 0 };

export async function onCopy(path: string, copy: string, sql: string): Promise<Body> {
  const src = new DatabaseSync(path, { readOnly: true });
  try {
    await backup(src, copy);
  } finally {
    src.close();
  }
  // Opened the way the sqlite3 shell runs: no foreign key enforcement, double-quoted strings allowed.
  const db = new DatabaseSync(copy, { enableForeignKeyConstraints: false, enableDoubleQuotedStringLiterals: true });
  try {
    db.setAuthorizer((action) =>
      action === constants.SQLITE_ATTACH || action === constants.SQLITE_DETACH ? constants.SQLITE_DENY : constants.SQLITE_OK,
    );
    return dryRun(db, sql);
  } finally {
    db.close();
  }
}

const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
const cut = (v: unknown) => (v === null ? "NULL" : String(v)).slice(0, 40);

/** Runs `sql` on the copy `db` and reads what it removed or changed. */
function dryRun(db: DatabaseSync, sql: string): Body {
  const all = (s: string) => db.prepare(s).all() as Record<string, unknown>[];
  const names = () => all("SELECT name FROM main.sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((r) => String(r.name));
  const count = (t: string) => Number(all(`SELECT count(*) AS n FROM main.${q(t)}`)[0]!.n);
  // Columns for the tiles; an INTEGER PRIMARY KEY is left out, as it is the rowid the tile already shows.
  const columns = (t: string) => {
    const info = all(`PRAGMA main.table_info(${q(t)})`);
    const keys = info.filter((r) => Number(r.pk) > 0);
    const alias = keys.length === 1 && String(keys[0]!.type).toUpperCase() === "INTEGER" ? keys[0]!.name : null;
    return info.filter((r) => r.name !== alias).map((r) => String(r.name));
  };
  const tables = names();
  const before = new Map(tables.map((t) => [t, { rows: count(t), cols: columns(t) }]));

  db.exec("CREATE TEMP TABLE nar_rows (tbl TEXT, rid INTEGER, cells TEXT); CREATE TEMP TABLE nar_hits (tbl TEXT PRIMARY KEY, n INTEGER)");
  tables.forEach((t, i) => {
    db.prepare("INSERT INTO temp.nar_hits (rowid, tbl, n) VALUES (?, ?, 0)").run(i + 1, t);
    const cells = `json_array(${before.get(t)!.cols.slice(0, 4).map((col) => `OLD.${q(col)}`).join(", ")})`;
    for (const [event, k] of [["DELETE", "d"], ["UPDATE", "u"]] as const) {
      const trigger = (rid: string) =>
        `CREATE TEMP TRIGGER nar_${k}${i} BEFORE ${event} ON main.${q(t)} BEGIN ` +
        `UPDATE temp.nar_hits SET n = n + 1 WHERE rowid = ${i + 1}; ` +
        `INSERT INTO temp.nar_rows SELECT ${lit(t)}, ${rid}, ${cells} WHERE (SELECT n FROM temp.nar_hits WHERE rowid = ${i + 1}) <= 200; END`;
      try {
        db.exec(trigger("OLD.rowid"));
      } catch {
        db.exec(trigger("NULL")); // a WITHOUT ROWID table
      }
    }
  });

  try {
    db.exec(sql);
  } catch (e) {
    // Our triggers can make a valid ALTER fail; a failure on the copy is not a dry run.
    throw new Error(`the SQL failed on the copy: ${(e as Error).message}`);
  }

  const after = new Set(names());
  const dropped = tables.filter((t) => !after.has(t));
  if (dropped.length > 0) {
    const gone = dropped.slice(0, 9).map((t, i): TableFact => ({ id: `d${i + 1}`, kind: "table", name: t, rows: before.get(t)!.rows }));
    const kept = [...after].slice(0, 9).map((t, i): TableFact => ({ id: `k${i + 1}`, kind: "table", name: t, rows: count(t) }));
    return {
      facts: [...gone, ...kept, { id: "t1", kind: "text", label: "table", value: dropped[0]! }],
      sets: [
        { id: "dropped", unit: "tables", factIds: gone.map((f) => f.id), total: dropped.length },
        ...(kept.length ? [{ id: "kept", unit: "tables" as const, factIds: kept.map((f) => f.id), total: after.size }] : []),
      ],
      target: "dropped",
      decoys: kept.length ? ["kept"] : [],
      typeBack: "t1",
      notes: [],
      severity: "critical",
      atRisk: Math.max(1, dropped.reduce((n, t) => n + before.get(t)!.rows, 0)),
    };
  }
  if ([...after].some((t) => before.get(t)?.cols.some((col) => !columns(t).includes(col)))) throw new Error("ALTER TABLE … DROP COLUMN: no dry run");

  const hits = all("SELECT tbl, n FROM temp.nar_hits WHERE n > 0 ORDER BY n DESC").map((r) => ({ t: String(r.tbl), n: Number(r.n) }));
  if (hits.length === 0) return NOTHING;
  const row = (prefix: string) => (r: Record<string, unknown>, i: number): RowFact => {
    const t = String(r.tbl);
    const values = JSON.parse(String(r.cells)) as unknown[];
    const cells = Object.fromEntries(before.get(t)!.cols.slice(0, 4).map((col, j) => [col, cut(values[j])]));
    return { id: `${prefix}${i + 1}`, kind: "row", table: t, rowid: Number(r.rid ?? 0), cells };
  };
  const affected = all("SELECT tbl, rid, cells FROM temp.nar_rows ORDER BY rowid LIMIT 9").map(row("r"));

  // Rows of the main table the statement leaves alone (exact for DELETE; for UPDATE while all touched rows were recorded).
  const main = hits[0]!;
  const deleted = before.get(main.t)!.rows - count(main.t);
  const exact = deleted >= main.n || main.n <= 200;
  const cols = before.get(main.t)!.cols.slice(0, 4);
  let untouched: RowFact[] = [];
  if (exact) {
    try {
      untouched = all(
        `SELECT ${lit(main.t)} AS tbl, rowid AS rid, json_array(${cols.map(q).join(", ")}) AS cells FROM main.${q(main.t)} ` +
          `WHERE rowid NOT IN (SELECT rid FROM temp.nar_rows WHERE tbl = ${lit(main.t)}) ORDER BY rowid LIMIT 9`,
      ).map(row("u"));
    } catch {
      // a WITHOUT ROWID table: no decoys
    }
  }
  const total = hits.reduce((n, h) => n + h.n, 0);
  return {
    facts: [...affected, ...untouched, { id: "t1", kind: "text", label: "table", value: main.t }],
    sets: [
      { id: "affected", unit: "rows", factIds: affected.map((f) => f.id), total },
      ...(untouched.length ? [{ id: "untouched", unit: "rows" as const, factIds: untouched.map((f) => f.id), total: count(main.t) - (deleted >= main.n ? 0 : main.n) }] : []),
    ],
    target: "affected",
    decoys: untouched.length ? ["untouched"] : [],
    typeBack: "t1",
    notes: [],
    severity: "high",
    atRisk: total,
  };
}
