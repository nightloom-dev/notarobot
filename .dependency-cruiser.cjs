// The arrows of docs/architecture/ARCHITECTURE.md ("Dependency rules"), checked by `npm run lint:deps`.
// Each rule is named after what it protects. A new arrow goes into the map first.

/** Any file of ours, as opposed to node_modules and Node built-ins. */
const REPO = "^(api|demo|e2e|local|packages|scripts|server|web)/";
/** Tests, fixtures and the tools around the product (they build repos and run the bin). */
const NOT_PRODUCT = "(\\.test\\.tsx?$|/fixtures/|^(demo|e2e|scripts)/)";

/** A rule that lets product code under `from` reach only the given repo paths (and itself). */
const only = (name, from, allowed, comment) => ({
  name,
  comment,
  from: { path: from, pathNot: NOT_PRODUCT },
  to: { path: REPO, pathNot: [from, ...allowed] },
});

const rules = [
  {
    name: "no-circular",
    comment: "Cycles made of type-only imports are allowed: they do not exist at run time.",
    from: {},
    to: { circular: true, viaOnly: { dependencyTypesNot: ["type-only"] } },
  },

  // ---- packages ----
  only("core-imports-nothing", "^packages/core/", [], "INV-9: packages/core ─► nothing."),
  {
    name: "pure-packages-use-no-node-built-ins",
    comment: "INV-9: core, api and screen run in the browser too. Their tests and fixtures may use Node.",
    from: { path: "^packages/(core|api|screen)/", pathNot: NOT_PRODUCT },
    to: { dependencyTypes: ["core"] },
  },
  only("api-and-remote-import-only-core", "^packages/(api|remote)/", ["^packages/core/"]),
  {
    name: "api-and-remote-use-only-types-from-core",
    comment: "packages/remote, packages/api ─► packages/core (types).",
    from: { path: "^packages/(api|remote)/" },
    to: { path: "^packages/core/", dependencyTypesNot: ["type-only"] },
  },
  {
    name: "remote-uses-no-fs-and-no-processes",
    comment: "packages/remote is outbound fetch only: no Node built-ins at all.",
    from: { path: "^packages/remote/", pathNot: NOT_PRODUCT },
    to: { dependencyTypes: ["core"] },
  },
  only("screen-imports-only-core", "^packages/screen/", ["^packages/core/"]),
  {
    name: "only-remote-imports-the-model-sdk",
    from: { pathNot: "^packages/remote/" },
    to: { path: "node_modules/@anthropic-ai/" },
  },
  {
    name: "only-screen-imports-lang-core",
    comment: "packages/screen ─► @openuidev/lang-core. The web renders through @openuidev/react-lang.",
    from: { pathNot: "^packages/screen/" },
    to: { path: "node_modules/@openuidev/lang-core/" },
  },

  // ---- local ----
  only("bin-imports-only-cli", "^local/bin/", ["^local/src/cli/"]),
  only("cli-imports-only-hook-guard-daemon", "^local/src/cli/", ["^local/src/(hook|guard|daemon)/"]),
  only(
    "hook-and-guard-import-only-core-and-api",
    "^local/src/(hook|guard)/",
    ["^packages/(core|api)/"],
    "Never analyzers, remote or the daemon: the hook stays fast and fails closed.",
  ),
  only("daemon-imports-only-challenges-and-api", "^local/src/daemon/", ["^local/src/challenges/", "^packages/api/"]),
  only("challenges-import-analyzers-and-packages", "^local/src/challenges/", [
    "^local/src/analyzers/",
    "^packages/(core|screen|remote|api)/",
  ]),
  only("analyzers-import-only-exec-core-remote", "^local/src/analyzers/", [
    "^local/src/exec/",
    "^packages/(core|remote)/",
  ]),
  only("exec-imports-only-node-built-ins", "^local/src/exec/", []),
  {
    name: "only-exec-spawns-processes",
    comment: "INV-1: node:child_process only in local/src/exec. Tests, demo, e2e and scripts build repos and run the bin.",
    from: { pathNot: ["^local/src/exec/", NOT_PRODUCT] },
    to: { path: "^(node:)?child_process$" },
  },
  {
    name: "only-analyzers-open-sqlite",
    from: { pathNot: ["^local/src/analyzers/", NOT_PRODUCT] },
    to: { path: "^(node:)?sqlite$" },
  },

  // ---- server ----
  only("server-imports-only-packages", "^server/", ["^packages/(api|screen|remote|core)/"]),
  {
    name: "vercel-function-only-calls-the-server-entry",
    from: { path: "^api/" },
    to: { pathNot: "^server/src/index\\.ts$" },
  },
  {
    name: "node-side-imports-packages-by-relative-path",
    comment:
      "Node and the Vercel builder load the .ts files directly, so a package name whose " +
      '"exports" points at a .ts file does not load there. Only the web uses the names.',
    from: { pathNot: "^web/" },
    to: { dependencyTypes: ["aliased-workspace"] },
  },

  // ---- web ----
  {
    name: "nothing-outside-web-imports-web",
    from: { pathNot: "^web/" },
    to: { path: "^web/" },
  },
  {
    name: "local-server-web-meet-only-through-packages",
    from: { path: "^(local|server|web)/", pathNot: NOT_PRODUCT },
    to: { path: REPO, pathNot: ["^packages/", "^$1/"] },
  },
  {
    name: "only-the-entry-imports-screens",
    comment: "Nothing imports web/src/screens, except main.tsx, which mounts them.",
    from: { pathNot: "^web/src/(screens/|main\\.tsx$)" },
    to: { path: "^web/src/screens/" },
  },
  only("screens-import-views-live-styles", "^web/src/screens/", ["^web/src/(views|live|styles)/"]),
  only("views-import-screen-core-styles", "^web/src/views/", ["^packages/(screen|core)/", "^web/src/styles/"]),
  {
    name: "views-use-only-types-from-core",
    from: { path: "^web/src/views/" },
    to: { path: "^packages/core/", dependencyTypesNot: ["type-only"] },
  },
  only("live-imports-only-api-and-core", "^web/src/live/", ["^packages/(api|core)/"]),

  // ---- everywhere ----
  {
    name: "packages-are-imported-through-their-index",
    comment: "One entry per module: outside a package only its src/index.ts is visible.",
    from: { path: "^(packages/[^/]+|[^/]+)/" },
    to: { path: "^packages/[^/]+/", pathNot: ["^$1/", "^packages/[^/]+/src/index\\.ts$"] },
  },
  {
    name: "modules-are-imported-through-their-index",
    comment:
      "One entry per module in local/src, web/src, server/src and packages/core/src. Styles have no index. " +
      "A test may use another module's fixtures (no-fixtures-in-prod keeps them out of product code).",
    from: { path: "^(local/src|web/src|server/src|packages/core/src)/([^/]+)/" },
    to: { path: "^$1/[^/]+/", pathNot: ["^$1/$2/", "^$1/[^/]+/index\\.tsx?$", "^web/src/styles/", "/fixtures/"] },
  },
  {
    name: "no-fixtures-in-prod",
    comment: "Files under fixtures/ are imported by tests only.",
    from: { pathNot: "(\\.test\\.tsx?$|\\.spec\\.ts$|/fixtures/)" },
    to: { path: "/fixtures/" },
  },
];

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: rules.map((rule) => ({ severity: "error", ...rule })),
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)\\.spike/|^(docs|web/dist|test-results|playwright-report)/" },
    // Type-only imports count as dependencies too.
    tsPreCompilationDeps: true,
    // Reads the root package.json next to each workspace's own, so that an import by
    // workspace name is recognised as one (node-side-imports-packages-by-relative-path).
    combinedDependencies: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "default"],
    },
  },
};
