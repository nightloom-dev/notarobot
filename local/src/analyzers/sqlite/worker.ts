// The SQLite dry run on its own thread: posts `{ body }` or `{ error }` back to index.ts.
import { parentPort, workerData } from "node:worker_threads";
import { onCopy } from "./copy.ts";

const { path, copy, sql } = workerData as { path: string; copy: string; sql: string };
onCopy(path, copy, sql).then(
  (body) => parentPort!.postMessage({ body }),
  (e: unknown) => parentPort!.postMessage({ error: e instanceof Error ? e.message : String(e) }),
);
