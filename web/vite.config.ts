import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Dev on 127.0.0.1:5283. /api goes to the playground server dev runner on 8897.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5283,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:8897" },
  },
});
