# screen: the challenge screen in OpenUI Lang

Owner: stream D. Map: `docs/architecture/ARCHITECTURE.md`. Spec: SPEC §7.

## Entry `packages/screen/src/index.ts`

| Export | What |
|---|---|
| `components`, `Challenge`, `TileGrid`, `WarpedNumber`, `NumberEntry`, `TypeBack`, `FactList`, `Note` | Specs without renderers (`defineComponent` with `component: null`); props are zod objects, positional in key order. The web defines each again with its React component |
| `library`, `ROOT` (`"Challenge"`), `TOOLS` | `createLibrary` over the specs, for the prompt and the parser |
| `promptFor(brief, plan)` → `{ system, user }` | `system` = `screenSystemPrompt`, fixed text (cacheable): `library.prompt` with our preamble, rules and `EXAMPLE`. `user` = the brief and plan as JSON in one `<data>` block (`<` escaped, so nothing inside can close it) |
| `EXAMPLE` | The canonical program for the force push of the video, ids in the analyzer's shape (`c` lost, `l` landing, `k` staying): it passes lint on facts of that shape with core's `plan`. Root first (the shell streams in first), then `$picked = []`, the `answer` mutation, the grid |
| `lint(program, facts, plan)` → `{ ok: true, choice, consequence }` or `{ ok: false, errors }` | SPEC §7.2 (AC-15), below. `consequence` (additive) is the Challenge's consequence template as written, placeholders kept: `fill(consequence, facts)` gives the sentence the denial and retry messages repeat |
| `defaultScreen(facts, plan)` → `{ program, choice, consequence }` | Deterministic, same shape, passes lint for every analyzer (tested on one fixture per analyzer) |
| `NOTE_TEXT` | One line per `NoteCode` (≤ 80 characters, no digits); the default screen and the prompt use it |
| `LOG_SCREEN`, `logComponents`, `LogScreen` | The log screen program: `root = LogScreen("<title>", log)` with `log = Query("log", {limit: 50}, <empty LogResponse>)`. `LogScreen(title, log)` gets the `Query("log")` result (a `LogResponse` of packages/api: `entries`, `totals`) and draws the totals and one row per challenge (AC-21). Not in `library`, so the model is never offered it: the web adds `logComponents` to its library (`[...components, ...logComponents]`); the entry is the `root` statement, so one library renders both programs |

## The canonical shape

```
root = Challenge("<title>", "<consequence>", [<body>], Action([@Run(answer)]), answer)
$picked = []                                   # select-all; type-number and type-back: $typed = ""
answer = Mutation("answer", {picked: $picked}) # or {typed: $typed}
grid = TileGrid(["c3", "k1", …], 3, $picked)   # or WarpedNumber(target, unit) + NumberEntry(label, $typed), or TypeBack(fact, $typed)
```

Body after the answer component: at most context, `FactList(set, 3..12)` and `Note(text)`.

## Lint rules

Rejected: parser errors (`createParser(library.toJSONSchema(), "Challenge")`), a cut-off program, unresolved or orphaned names, a name defined twice, a root other than `Challenge`; a component, tool or step outside the library (`Query`, `@OpenUrl`, `@Set`… included); any expression other than literals, references, component calls and the one `$binding` (no `+`, ternaries, member access); not exactly one answer component (`TileGrid` → select-all, `NumberEntry` → type-number, `TypeBack` → type-back) or a kind not in `plan.kinds`; the state, the mutation, `submit` or `result` not exactly as in the canonical shape; a second `Mutation`; tiles not 2–9 unique ids from the target and decoy sets, fewer than `plan.minTarget` target or `plan.minDecoys` decoy tiles; columns other than 2 or 3; `FactList` max outside 3–12; an unknown set or fact; type-number without `WarpedNumber(plan.target, …)`; a `WarpedNumber` of another set; type-back of a fact other than `plan.typeBack`; in model text a digit, a URL, a brace outside a valid placeholder, or more characters than the prop allows (`MAX_TEXT` of library.ts: title 70, consequence 90 measured after `fill` with the facts, so a placeholder counts as the text the human reads, unit 20, label 40, note 80; the same numbers are in the component descriptions and the rules of the prompt); placeholders anywhere but the consequence, of a form other than `{n:}`, `{who:}`, `{what:}`, of an unknown set, or `{who:}` of a set that is not all commits; a program over 2,000 characters.

The returned `choice` is read from the program (tiles in display order, `plan.target` for type-number, the TypeBack fact); `answerKey` in core builds the key from it.

## Default screen

Kind = the first of `plan.kinds` it can build (select-all needs at least one target tile and two tiles in all; type-number a target set with a total; type-back `plan.typeBack`). Grid: up to 9 tiles, at least `minDecoys` decoys taken in turn from each decoy set, the rest targets, order by a hash of the id (mixed, same every time); 3 columns past 4 tiles. Titles and the consequence verb come from a table per analyzer; the consequence is `This would <verb> {who:T}'s {n:T} commits` for commits, `This would <verb> {n:T} {what:T}` otherwise, and `This cannot be undone` for `fallback` or an empty target. One `Note` per note code. `FactList(target, 3)` under a typed answer when the target set has facts other than the type-back fact.
