// The typed kinds of challenge: a set's total in warped digits and a number to type, a text fact
// in warped letters to type back, and a one-line note. The values come from the facts (code), the
// labels from the program; `$typed` holds what the human types.
import type {
  Note as NoteSpec,
  NumberEntry as NumberEntrySpec,
  TypeBack as TypeBackSpec,
  WarpedNumber as WarpedNumberSpec,
} from "@notarobot/screen";
import { type ComponentRenderer, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { Info } from "lucide-react";
import { useId } from "react";
import type { z } from "zod";
import { useFacts } from "./context.tsx";
import { count } from "./tiles.tsx";
import { Warped } from "./warp.tsx";

type Typed = { typed: unknown };

/** The input every typed kind uses, bound to `$typed`. */
function Entry(props: Typed & { label: string; numeric: boolean }) {
  const id = useId();
  const typed = useStateField("typed", props.typed);
  const streaming = useIsStreaming();
  const { frame } = useFacts();
  const value = typeof typed.value === "string" ? typed.value : "";
  return (
    <div className="entry">
      <label className="entry-label" htmlFor={id}>
        {props.label}
      </label>
      <input
        id={id}
        className="entry-input mono"
        type="text"
        inputMode={props.numeric ? "numeric" : "text"}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        disabled={streaming || frame?.closed}
        onChange={(e) => typed.setValue(e.target.value)}
      />
    </div>
  );
}

export const WarpedNumberView: ComponentRenderer<z.infer<typeof WarpedNumberSpec.props>> = ({ props }) => {
  const { facts } = useFacts();
  const set = facts.sets.find((s) => s.id === props.set);
  if (!set) return null;
  return (
    <figure className="warped-box" data-kind="number">
      <Warped text={count(set.total)} label={`${count(set.total)} ${props.unit}`} />
      <figcaption className="warped-unit">{props.unit}</figcaption>
    </figure>
  );
};

export const NumberEntryView: ComponentRenderer<z.infer<typeof NumberEntrySpec.props>> = ({ props }) => (
  <Entry typed={props.typed} label={props.label} numeric />
);

export const TypeBackView: ComponentRenderer<z.infer<typeof TypeBackSpec.props>> = ({ props }) => {
  const { byId } = useFacts();
  const fact = byId.get(props.fact);
  if (fact?.kind !== "text") return null;
  return (
    <>
      <figure className="warped-box" data-kind="text">
        <Warped text={fact.value} label={`${fact.label}: ${fact.value}`} />
        <figcaption className="warped-unit">{fact.label}</figcaption>
      </figure>
      <Entry typed={props.typed} label={`Type the ${fact.label} exactly`} numeric={false} />
    </>
  );
};

export const NoteView: ComponentRenderer<z.infer<typeof NoteSpec.props>> = ({ props }) => (
  <p className="note">
    <Info aria-hidden="true" />
    {props.text}
  </p>
);
