import type { Answer, AnswerKey, Check, Plan, ScreenChoice } from "../challenge.ts";
import type { Facts } from "../facts.ts";

/** Allowed kinds and the required tile mix, from the facts alone (SPEC §7.2). */
export function plan(facts: Facts): Plan {
  throw new Error("not implemented: A");
}

/** The correct answer for what the screen asks. Takes no model text (INV-2). */
export function answerKey(facts: Facts, plan: Plan, choice: ScreenChoice): AnswerKey {
  throw new Error("not implemented: A");
}

/**
 * Checks one answer. Select-all must equal the key exactly; a number matches after removing
 * separators (`1,284` = `1284`); text matches after trimming. `elapsedMs < minMs` is `too-fast`.
 * Stop is not an answer to check: the caller handles `{ stop: true }` before calling this.
 */
export function check(key: AnswerKey, answer: Answer, elapsedMs: number, minMs: number): Check {
  throw new Error("not implemented: A");
}

/**
 * Fills the placeholders of a model-written consequence: `{n:<set>}` (the set total),
 * `{who:<set>}` (first names of the set's commit authors, "2 people" past two), `{what:<set>}` (unit).
 */
export function fill(template: string, facts: Facts): string {
  throw new Error("not implemented: A");
}
