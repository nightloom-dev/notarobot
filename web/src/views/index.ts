// The React side of the packages/screen library: one renderer per component, same names and props,
// root Challenge; and the facts every tile and number is drawn from. Written by stream E.
import { components, ROOT } from "@notarobot/screen";
import { createLibrary, defineComponent, type ComponentRenderer } from "@openuidev/react-lang";
import { ChallengeView } from "./Challenge.tsx";
import { TileGridView } from "./TileGrid.tsx";

export { FactsProvider, type ChallengeFrame } from "./context.tsx";

/** Not drawn yet (stream E, M2): renders nothing rather than breaking the screen. */
const later: ComponentRenderer = () => null;

const renderers: Record<string, ComponentRenderer<any>> = {
  Challenge: ChallengeView,
  TileGrid: TileGridView,
};

/** The library `Renderer` gets: packages/screen's specs with React renderers. */
export const library = createLibrary({
  root: ROOT,
  components: components.map(({ name, description, props }) =>
    defineComponent({ name, description, props, component: renderers[name] ?? later }),
  ),
});
