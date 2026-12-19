#!/usr/bin/env node
// The `notarobot` bin. Node (22.18 or newer) runs the .ts sources directly, with type stripping.
import { main } from "../src/cli/index.ts";

process.exitCode = await main(process.argv.slice(2));
