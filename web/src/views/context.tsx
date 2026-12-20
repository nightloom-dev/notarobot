// What the views read besides their props: the facts every tile and number is drawn from, and the
// frame the screen puts around a challenge (timer, strikes, Stop). Both come from code, never from
// the model's program.
import type { Fact, Facts } from "@notarobot/core";
import { createContext, useContext, useMemo, type ReactNode } from "react";

/** The parts of a challenge that code owns: the clock, the strikes and the Stop button. */
export type ChallengeFrame = {
  /** ISO time the challenge expires; the header counts down to it. */
  expiresAt?: string;
  /** Answers left before the challenge is denied, as the daemon last said. */
  attemptsLeft: number;
  /** Stop the agent. Code, not the program: it works even when the program is broken. */
  onStop?: () => void;
  /** Set once the challenge has a verdict; the buttons then stay disabled. */
  closed?: boolean;
  /** The screen sits in a page with its own h1 (the playground): its title is then an h2. */
  nested?: boolean;
};

type FactsContext = {
  facts: Facts;
  byId: Map<string, Fact>;
  frame: ChallengeFrame | null;
  /** The clock ages are counted from: the recording's time for a recorded screen, else now. */
  now: number | undefined;
};

const Ctx = createContext<FactsContext | null>(null);

/** Gives the tiles, warped numbers and type-backs inside it the facts their ids point at. */
export function FactsProvider(props: { facts: Facts; frame?: ChallengeFrame; asOf?: string; children: ReactNode }) {
  const { facts, frame, asOf } = props;
  const value = useMemo(
    () => ({
      facts,
      byId: new Map(facts.facts.map((f) => [f.id, f])),
      frame: frame ?? null,
      now: asOf ? Date.parse(asOf) : undefined,
    }),
    [facts, frame, asOf],
  );
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}

export function useFacts(): FactsContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("A challenge view rendered outside FactsProvider");
  return ctx;
}

/** Ids in the target set: what is at risk. */
export function useTargetIds(): Set<string> {
  const { facts } = useFacts();
  return useMemo(() => new Set(facts.sets.find((s) => s.id === facts.target)?.factIds), [facts]);
}

/** True after a wrong answer: the target tiles then show in the accent. */
export const RevealContext = createContext(false);
