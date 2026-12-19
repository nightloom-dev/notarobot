// The app: the live build (served by the daemon) or the playground build (VITE_PLAYGROUND=1).
import { Logo } from "../styles/tick.tsx";
import { LiveApp } from "./Live.tsx";

function PlaygroundApp() {
  return (
    <div className="app">
      <header className="topbar">
        <Logo />
      </header>
      <main className="page">
        <section className="state">
          <h1 className="state-title">Prove you are not a robot who presses Yes.</h1>
          <p className="state-text">The playground is on its way.</p>
        </section>
      </main>
    </div>
  );
}

export function App() {
  return import.meta.env.VITE_PLAYGROUND ? <PlaygroundApp /> : <LiveApp />;
}
