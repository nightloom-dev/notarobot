// A readable sample of a set, for context beside a typed answer: "3 of 1,284 rows".
import type { Fact } from "@notarobot/core";
import type { FactList as FactListSpec } from "@notarobot/screen";
import type { ComponentRenderer } from "@openuidev/react-lang";
import type { z } from "zod";
import { useFacts } from "./context.tsx";
import { age, count, firstName, size } from "./tiles.tsx";

function Line({ fact }: { fact: Fact }) {
  const { now } = useFacts();
  switch (fact.kind) {
    case "commit":
      return (
        <>
          <span className="line-lead">{fact.you ? "You" : firstName(fact.author)}</span>
          <span className="line-main">{fact.subject}</span>
          <span className="line-meta mono">
            {fact.sha.slice(0, 7)} · {age(fact.date, now)}
          </span>
        </>
      );
    case "row":
      return (
        <span className="line-cells">
          {Object.entries(fact.cells)
            .slice(0, 4)
            .map(([col, value]) => (
              <span key={col}>
                <span className="cell-col mono">{col}</span> {value}
              </span>
            ))}
        </span>
      );
    case "file":
      return (
        <>
          <span className="line-main mono">{fact.path}</span>
          {fact.secret && <span className="chip chip-secret">secret</span>}
          <span className="line-meta mono">{size(fact.bytes)}</span>
        </>
      );
    case "package":
      return (
        <>
          <span className="line-main mono">{fact.name}</span>
          {fact.createdAt && <span className="line-meta">created {age(fact.createdAt, now)} ago</span>}
        </>
      );
    case "table":
      return (
        <>
          <span className="line-main mono">{fact.name}</span>
          <span className="line-meta">{count(fact.rows)} rows</span>
        </>
      );
    case "text":
      return (
        <>
          <span className="line-lead">{fact.label}</span>
          <span className="line-main mono">{fact.value}</span>
        </>
      );
  }
}

export const FactListView: ComponentRenderer<z.infer<typeof FactListSpec.props>> = ({ props }) => {
  const { facts, byId } = useFacts();
  const set = facts.sets.find((s) => s.id === props.set);
  if (!set) return null;
  const shown = set.factIds.slice(0, Math.max(1, props.max)).flatMap((id) => byId.get(id) ?? []);
  if (shown.length === 0) return null;
  return (
    <section className="fact-list" aria-label={`Sample of ${set.id}`}>
      <p className="fact-list-head">
        {shown.length < set.total ? `${shown.length} of ${count(set.total)} ${set.unit}` : `${set.unit}`}
        <span>{set.id}</span>
      </p>
      <ul>
        {shown.map((fact) => (
          <li key={fact.id} data-kind={fact.kind}>
            <Line fact={fact} />
          </li>
        ))}
      </ul>
    </section>
  );
};
