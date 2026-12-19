import type { Brief, BriefFact, SizeBucket } from "../challenge.ts";
import type { Fact, Facts } from "../facts.ts";

const DAY = 86_400_000;

const bucket = (n: number, small: number, medium: number): SizeBucket =>
  n <= 0 ? "empty" : n < small ? "small" : n < medium ? "medium" : "large";

const age = (iso: string, now: number): "hours" | "days" | "weeks" | "months" | "years" => {
  const d = (now - Date.parse(iso)) / DAY;
  return !(d >= 1) ? "hours" : d < 7 ? "days" : d < 30 ? "weeks" : d < 365 ? "months" : "years";
};

/**
 * The redacted model input: ids, kinds, set membership and structure. No commit subject, row value,
 * author name, email or file content ever reaches it (INV-8, AC-17): authors become slots `A1`, `A2`…
 * in order of appearance, files their basename, rows their column names, text facts their label.
 * Ages are relative to `Date.now()`.
 */
export function brief(facts: Facts): Brief {
  const now = Date.now();
  const slots: string[] = [];
  const one = (f: Fact): BriefFact => {
    switch (f.kind) {
      case "commit": {
        const key = f.email.toLowerCase();
        if (!slots.includes(key)) slots.push(key);
        return { id: f.id, kind: "commit", author: `A${slots.indexOf(key) + 1}`, you: f.you, age: age(f.date, now) };
      }
      case "file": {
        const name = f.path.replace(/\/+$/, "").split("/").pop() ?? "";
        const dot = name.lastIndexOf(".");
        return {
          id: f.id,
          kind: "file",
          name,
          ext: dot > 0 ? name.slice(dot + 1) : "",
          git: f.git,
          secret: f.secret,
          dir: f.dir,
          rebuildable: f.rebuildable,
          size: bucket(f.bytes, 10_000, 1_000_000),
        };
      }
      case "row":
        return { id: f.id, kind: "row", table: f.table, columns: Object.keys(f.cells) };
      case "table":
        return { id: f.id, kind: "table", name: f.name, size: bucket(f.rows, 100, 10_000) };
      case "package":
        return {
          id: f.id,
          kind: "package",
          name: f.name,
          exists: f.exists,
          holding: f.holding,
          installScripts: f.installScripts,
          young: f.createdAt !== undefined && now - Date.parse(f.createdAt) <= 30 * DAY,
          flagged: (f.flaggedIssues ?? 0) > 0,
        };
      case "text":
        return { id: f.id, kind: "text", label: f.label };
    }
  };
  return {
    analyzer: facts.analyzer,
    verb: facts.command.verb,
    ...(facts.command.sub === undefined ? {} : { sub: facts.command.sub }),
    severity: facts.severity,
    facts: facts.facts.map(one),
    sets: facts.sets.map((s) => ({ ...s, factIds: [...s.factIds] })),
    target: facts.target,
    decoys: [...facts.decoys],
    notes: [...facts.notes],
  };
}
