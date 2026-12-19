// The app: the live build (served by the daemon) or the playground build (VITE_PLAYGROUND=1).
import { LiveApp } from "./Live.tsx";
import { PlaygroundApp } from "./Playground.tsx";

export function App() {
  return import.meta.env.VITE_PLAYGROUND ? <PlaygroundApp /> : <LiveApp />;
}
