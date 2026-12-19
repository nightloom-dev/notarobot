// Local dev runner: serves handle() on 127.0.0.1:8897. Vite proxies /api here.
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { handle } from "./src/index.ts";

const PORT = 8897;

createServer(async (req, res) => {
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const hasBody = req.method !== "GET" && req.method !== "HEAD";

    // Throws on a method fetch forbids (TRACE, CONNECT): answered below, the runner stays up.
    const response = await handle(
      new Request(`http://127.0.0.1:${PORT}${req.url}`, {
        method: req.method,
        headers,
        body: hasBody ? Buffer.concat(chunks) : undefined,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    // Piped, not buffered, so a streamed response reaches the page as it is written.
    if (response.body) await pipeline(Readable.fromWeb(response.body), res);
    else res.end();
  } catch (cause) {
    console.error(cause);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(PORT, "127.0.0.1", () => console.log(`server: http://127.0.0.1:${PORT}`));
