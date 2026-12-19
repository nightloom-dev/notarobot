#!/usr/bin/env node
// AC-25: the built web bundle must not contain a key or the names of server secrets.
// Usage: node scripts/scan-bundle.mjs [dir=web/dist] | --self-test
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FORBIDDEN = {
  "model key prefix": /sk-ant-/,
  "ANTHROPIC": /ANTHROPIC/,
  "MONID": /MONID/,
  "secret-named VITE_ variable": /VITE_[A-Z0-9_]*(KEY|TOKEN|SECRET)/,
};

/** Returns one "file: reason" line per forbidden pattern found under dir. */
function scan(dir) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  if (files.length === 0) throw new Error(`${dir} has no files to scan`);
  return files.flatMap((entry) => {
    const file = join(entry.parentPath, entry.name);
    const text = readFileSync(file, "latin1");
    return Object.entries(FORBIDDEN)
      .filter(([, pattern]) => pattern.test(text))
      .map(([reason]) => `${file}: ${reason}`);
  });
}

function selfTest() {
  const dir = mkdtempSync(join(tmpdir(), "scan-bundle-"));
  try {
    const plant = (text) => {
      writeFileSync(join(dir, "chunk.js"), `const a=1;${text};export{a}`);
      return scan(dir);
    };
    const cases = [
      // Joined at run time so that this file holds no key-shaped string itself.
      [`const k="${["sk", "ant", "api03", "x".repeat(24)].join("-")}"`, 1],
      ['const n="ANTHROPIC_API_KEY"', 1],
      ['const n="MONID_API_KEY"', 1],
      ["const u=import.meta.env.VITE_PROXY_TOKEN", 1],
      ['const ok="via Monid, token budget, VITE_PLAYGROUND"', 0],
    ];
    for (const [text, expected] of cases) {
      const hits = plant(text);
      if (hits.length !== expected) {
        throw new Error(`self-test: expected ${expected} hit(s) for ${text}, got ${hits.length}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("scan-bundle self-test: a planted key and secret names are caught, ordinary text passes");
}

if (process.argv[2] === "--self-test") {
  selfTest();
} else {
  const dir = process.argv[2] ?? "web/dist";
  const hits = scan(dir);
  if (hits.length > 0) {
    console.error(hits.join("\n"));
    process.exit(1);
  }
  console.log(`scan-bundle: ${dir} is clean`);
}
