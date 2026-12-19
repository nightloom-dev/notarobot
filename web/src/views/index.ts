// The React side of the packages/screen library: one renderer per component, same names and props,
// root Challenge; and the facts every tile and number is drawn from. Written by stream E.
import type { Facts } from "@notarobot/core";
import { components, ROOT } from "@notarobot/screen";
import { createLibrary, defineComponent, type ComponentRenderer } from "@openuidev/react-lang";
import type { ReactNode } from "react";

const notImplemented: ComponentRenderer = () => {
  throw new Error("not implemented: E");
};

/** The library `Renderer` gets: packages/screen's specs with React renderers. */
export const library = createLibrary({
  root: ROOT,
  components: components.map(({ name, description, props }) =>
    defineComponent({ name, description, props, component: notImplemented }),
  ),
});

/** Gives the tiles, warped numbers and type-backs inside it the facts their ids point at. */
export function FactsProvider(props: { facts: Facts; children: ReactNode }): ReactNode {
  throw new Error("not implemented: E");
}
