// npm publish (SPEC §5, U3): `npm pack --dry-run --json --ignore-scripts` lists what would be uploaded;
// top-level entries of the package folder that npm leaves out are decoys. No script runs, so files a
// prepack build would create are not listed: the `scripts-not-run` note says so.
import { lstat, readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { Command, FileFact } from "../../../../packages/core/src/index.ts";
import { npmPackDryRun } from "../../exec/index.ts";
import { byRisk, du, type Git, rebuildName, sample, secret, statusOf } from "../files.ts";
import { repo } from "../git.ts";
import type { Body } from "../index.ts";

const VALUE_OPTS = new Set(["--tag", "--access", "--otp", "--registry", "--provenance-file"]);

/** The folder `npm publish` would publish; workspaces, tarballs and URLs have no dry run here. */
export function publishArgs(argv: string[]): { folder: string; dryRun: boolean } {
  let folder = ".";
  let dryRun = false;
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "-w" || a === "--workspace" || a.startsWith("--workspace=") || a === "--workspaces" || a === "-ws") throw new Error("npm publish of workspaces");
    if (VALUE_OPTS.has(a)) i++;
    else if (a === "--dry-run") dryRun = true;
    else if (!a.startsWith("-")) folder = a;
  }
  if (/\.(tgz|tar\.gz)$|^[a-z+]+:/.test(folder)) throw new Error("npm publish of a tarball or URL");
  return { folder, dryRun };
}

type Packed = { files: { path: string; size: number }[] }[];

export async function npmPublish(c: Command, cwd: string, signal: AbortSignal): Promise<Body> {
  const { folder, dryRun } = publishArgs(c.argv);
  if (dryRun) return { facts: [], sets: [], target: "uploaded", decoys: [], notes: [], severity: "high", atRisk: 0 };
  const dir = resolve(cwd, folder);
  const packed = (await npmPackDryRun(dir, { signal })) as Packed;
  const files = packed[0]?.files ?? [];

  const r = repo(dir, signal);
  const top = await r.run(["rev-parse", "--show-toplevel"]);
  const root = top.code === 0 ? top.stdout.trim() : null;
  const status = root ? await statusOf(r, ["."]) : null;
  const gitOf = (abs: string): Git => (root && status ? status.of(relative(root, abs)) : "none");

  const fact = (abs: string, bytes: number, isDir: boolean): FileFact => {
    const path = relative(cwd, abs);
    const git = gitOf(abs);
    return { id: "", kind: "file", path, bytes, git, secret: secret(path), dir: isDir, rebuildable: git === "ignored" && rebuildName(path) };
  };
  const uploaded = files.map((f) => fact(join(dir, f.path), f.size, false)).sort(byRisk);

  const tops = new Set(files.map((f) => f.path.split("/")[0]));
  const left: FileFact[] = [];
  for (const name of await readdir(dir)) {
    if (tops.has(name) || name === ".git") continue;
    const st = await lstat(join(dir, name));
    left.push(fact(join(dir, name), st.isDirectory() ? await du(join(dir, name)) : st.size, st.isDirectory()));
  }
  left.sort(byRisk);

  const up = sample(uploaded, "f", (f) => f.path);
  const out = sample(left, "k", (f) => f.path);
  return {
    facts: [...up, ...out],
    sets: [
      { id: "uploaded", unit: "files", factIds: up.map((f) => f.id), total: uploaded.length },
      ...(out.length ? [{ id: "left-out", unit: "files" as const, factIds: out.map((f) => f.id), total: left.length }] : []),
    ],
    target: "uploaded",
    decoys: out.length ? ["left-out"] : [],
    notes: ["scripts-not-run"],
    severity: "high", // "critical" makes core's plan type-back only; the secret badge carries the alarm
    atRisk: uploaded.length,
  };
}
