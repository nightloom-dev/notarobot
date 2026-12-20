// The React side of the packages/screen library: one renderer per component, same names and props,
// root Challenge; and the facts every tile and number is drawn from. Written by stream E.
import { components, logComponents, ROOT } from "@notarobot/screen";
import { createLibrary, defineComponent, type ComponentRenderer } from "@openuidev/react-lang";
import { ChallengeView } from "./Challenge.tsx";
import { NoteView, NumberEntryView, TypeBackView, WarpedNumberView } from "./entries.tsx";
import { FactListView } from "./FactList.tsx";
import { LogScreenView } from "./LogScreen.tsx";
import { TileGridView } from "./TileGrid.tsx";

export { FactsProvider, type ChallengeFrame } from "./context.tsx";
export { LOG_SCREEN } from "@notarobot/screen";
export { age, count, size } from "./tiles.tsx";

const renderers: Record<string, ComponentRenderer<any>> = {
  Challenge: ChallengeView,
  TileGrid: TileGridView,
  WarpedNumber: WarpedNumberView,
  NumberEntry: NumberEntryView,
  TypeBack: TypeBackView,
  FactList: FactListView,
  Note: NoteView,
  LogScreen: LogScreenView,
};

/**
 * The library `Renderer` gets: packages/screen's specs with React renderers. The log screen's
 * components are added here only, so the model is never offered them; one library renders both.
 */
export const library = createLibrary({
  root: ROOT,
  components: [...components, ...logComponents].map(({ name, description, props }) =>
    defineComponent({ name, description, props, component: renderers[name]! }),
  ),
});
