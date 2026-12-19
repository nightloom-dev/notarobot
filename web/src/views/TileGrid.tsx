// Tiles the human ticks: each id is a fact, drawn by code as a card. Picks go to `$picked`.
import type { TileGrid as TileGridSpec } from "@notarobot/screen";
import { type ComponentRenderer, useIsStreaming, useStateField } from "@openuidev/react-lang";
import { useContext } from "react";
import type { z } from "zod";
import { Checkbox } from "../styles/tick.tsx";
import { RevealContext, useFacts, useTargetIds } from "./context.tsx";
import { TileCard } from "./tiles.tsx";

type Props = z.infer<typeof TileGridSpec.props>;

export const TileGridView: ComponentRenderer<Props> = ({ props }) => {
  const picked = useStateField("picked", props.picked);
  const streaming = useIsStreaming();
  const { byId, frame } = useFacts();
  const targets = useTargetIds();
  const reveal = useContext(RevealContext);
  const value = Array.isArray(picked.value) ? (picked.value as string[]) : [];
  const tiles = (Array.isArray(props.tiles) ? props.tiles : []).filter((id) => byId.has(id));
  const toggle = (id: string) =>
    picked.setValue(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <div className="tile-grid" data-columns={props.columns === 2 ? 2 : 3} role="group" aria-label="Tiles">
      {tiles.map((id) => {
        const fact = byId.get(id);
        if (!fact) return null;
        const on = value.includes(id);
        return (
          <button
            key={id}
            type="button"
            className="tile"
            data-kind={fact.kind}
            data-fact={id}
            data-at-risk={reveal && targets.has(id)}
            aria-pressed={on}
            disabled={streaming || frame?.closed}
            onClick={() => toggle(id)}
          >
            <TileCard fact={fact} />
            <Checkbox checked={on} size={20} className="tile-check" />
          </button>
        );
      })}
    </div>
  );
};
