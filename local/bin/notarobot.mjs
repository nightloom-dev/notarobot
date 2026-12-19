#!/usr/bin/env node
// The `notarobot` bin. Node (22.18 or newer) runs the .ts sources directly, with type stripping.
import { enableCompileCache } from "node:module";

enableCompileCache(); // the hook runs before every Bash call: reuse compiled code (INV-4)
const { main } = await import("../src/cli/index.ts");

process.exitCode = await main(process.argv.slice(2));
