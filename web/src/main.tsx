// Placeholder entry until the app shell exists (stream E). Two builds: live (served by the daemon)
// and playground (VITE_PLAYGROUND=1, on Vercel).
import { createRoot } from "react-dom/client";

const mode = import.meta.env.VITE_PLAYGROUND ? "playground" : "live";

function App() {
  return (
    <main>
      <h1>I'm Not a Robot</h1>
      <p role="status">The {mode} interface is on its way.</p>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");
createRoot(root).render(<App />);
