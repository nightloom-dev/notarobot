import type { Brief } from "../challenge.ts";
import type { Facts } from "../facts.ts";

/**
 * The redacted model input: ids, kinds, set membership and structure. No commit subject, row value,
 * author name, email or file content ever reaches it (INV-8, AC-17).
 */
export function brief(facts: Facts): Brief {
  throw new Error("not implemented: A");
}
