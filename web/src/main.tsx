// Two builds: live (served by the daemon) and playground (VITE_PLAYGROUND=1, on Vercel).
// Fonts are bundled from npm: the phone loads this page from the daemon on the LAN, offline from any CDN.
import "@fontsource-variable/fraunces/opsz.css";
import "@fontsource-variable/fraunces/opsz-italic.css";
import "@fontsource-variable/public-sans/wght.css";
import "@fontsource/dm-mono/400.css";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/report.css";
import "./styles/figure.css";
import "./styles/challenge.css";
import "./styles/tiles.css";
import "./styles/entries.css";
import "./styles/playground.css";
import "./styles/program.css";
import "./styles/log.css";
import { createRoot } from "react-dom/client";
import { App } from "./screens/index.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");
// No StrictMode: the live client opens one SSE connection per page, and a doubled init would leak one.
createRoot(root).render(<App />);
