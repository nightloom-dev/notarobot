// The mechanical check of a challenge program (SPEC §7.2, AC-15, INV-6): only our components, only
// known ids and sets, the planned tile mix, no digit or URL in model text, placeholders of the three
// forms, the answer mutation and binding exactly as in the canonical shape. A program that fails is
// never shown; the default screen takes its place.
import { createParser, parseExpression, split, tokenize, walkAST } from "@openuidev/lang-core";
import type { ASTNode } from "@openuidev/lang-core";
import { fill, type Facts, type Kind, type Plan, type ScreenChoice } from "../../core/src/index.ts";
import { library, MAX_TEXT, ROOT } from "./library.ts";

/** `consequence`: the Challenge's consequence template as written; `fill(consequence, facts)` gives the sentence. */
export type LintResult = { ok: true; choice: ScreenChoice; consequence: string } | { ok: false; errors: string[] };

export const MAX_PROGRAM = 2000;

const parser = createParser(library.toJSONSchema(), ROOT);
const DIGIT = /\p{Nd}/u;
const URL_LIKE = /https?:|www\.|\.(com|org|net|io|dev|ai)\b/i;
const PLACEHOLDER = /\{(n|who|what):([^{}]*)\}/g;

/** What each positional argument of a component is. Text caps are the ones in library.ts. */
type Arg =
  | { text: number; placeholders?: true }
  | { range: [number, number] }
  | "tiles" | "set" | "fact" | "binding" | "body" | "submit" | "result";
const ARGS: Record<string, Arg[]> = {
  Challenge: [{ text: MAX_TEXT.title }, { text: MAX_TEXT.consequence, placeholders: true }, "body", "submit", "result"],
  TileGrid: ["tiles", { range: [2, 3] }, "binding"],
  WarpedNumber: ["set", { text: MAX_TEXT.unit }],
  NumberEntry: [{ text: MAX_TEXT.label }, "binding"],
  TypeBack: ["fact", "binding"],
  FactList: ["set", { range: [3, 12] }],
  Note: [{ text: MAX_TEXT.note }],
};
const BODY = new Set(Object.keys(ARGS).filter((name) => name !== ROOT));
const ANSWER_KIND: Record<string, Kind> = { TileGrid: "select-all", NumberEntry: "type-number", TypeBack: "type-back" };

/** One expression, as the parser reads the right side of a statement. */
const ast = (source: string): string => JSON.stringify(parseExpression(split(tokenize(`x = ${source}`))[0]!.tokens));
const SUBMIT = ast("Action([@Run(answer)])");
const RESULT = ast("answer");
/** The binding of each kind: its state, its default and the mutation that sends it. */
const BINDING = {
  picked: { state: "$picked", empty: ast("[]"), mutation: ast('Mutation("answer", {picked: $picked})') },
  typed: { state: "$typed", empty: ast('""'), mutation: ast('Mutation("answer", {typed: $typed})') },
};

type Comp = Extract<ASTNode, { k: "Comp" }>;
const str = (node: ASTNode | undefined): string | null => (node?.k === "Str" ? node.v : null);

/**
 * Checks a model program against the facts and plan and reads what it asks. Rejects parser errors,
 * a root other than Challenge, unknown ids or sets, a wrong tile mix, digits in model text, unknown
 * placeholders, URLs, over 2,000 characters, and a mutation not in the canonical shape.
 */
export function lint(program: string, facts: Facts, plan: Plan): LintResult {
  const errors: string[] = [];
  if (program.length > MAX_PROGRAM) errors.push(`program over ${MAX_PROGRAM} characters`);
  const parsed = parser.parse(program);
  errors.push(...parsed.meta.errors.map((e) => e.message));
  if (parsed.meta.incomplete) errors.push("the program is cut off");
  for (const name of parsed.meta.unresolved) errors.push(`"${name}" is used but never defined`);
  for (const name of parsed.meta.orphaned) errors.push(`"${name}" is not reachable from root`);
  if (parsed.root?.typeName !== ROOT) errors.push(`root must call ${ROOT}`);

  const statements = split(tokenize(program)).map((s) => ({ id: s.id, expr: parseExpression(s.tokens) }));
  const byId = new Map(statements.map((s) => [s.id, s.expr]));
  if (byId.size !== statements.length) errors.push("a name is defined twice");

  const sets = new Map(facts.sets.map((s) => [s.id, s]));
  const factIds = new Set(facts.facts.map((f) => f.id));
  const inSet = (id: string, setIds: string[]) => setIds.some((s) => sets.get(s)?.factIds.includes(id));
  const answers: Comp[] = [];
  const warped: (string | null)[] = [];
  const stateRefs = new Set<string>();
  let mutations = 0;
  /** A body item: an inline component or a reference to a component statement. */
  const resolve = (node: ASTNode): ASTNode | undefined => (node.k === "Ref" ? byId.get(node.n) : node);

  const checkText = (value: string, arg: { text: number; placeholders?: true }, where: string) => {
    let rest = value;
    if (arg.placeholders) {
      rest = value.replace(PLACEHOLDER, (_, form: string, setId: string) => {
        const target = sets.get(setId);
        if (!target) errors.push(`${where}: placeholder of unknown set "${setId}"`);
        else if (form === "who" && !target.factIds.every((id) => facts.facts.find((f) => f.id === id)?.kind === "commit")) {
          errors.push(`${where}: {who:${setId}} needs a set of commits`);
        }
        return "";
      });
    }
    if (/[{}]/.test(rest)) errors.push(`${where}: unknown placeholder in ${JSON.stringify(value)}`);
    if (DIGIT.test(rest)) errors.push(`${where}: digit in text ${JSON.stringify(value)}`);
    if (URL_LIKE.test(rest)) errors.push(`${where}: URL in text ${JSON.stringify(value)}`);
    // Measured as the human reads it: placeholders filled from the facts.
    if ((arg.placeholders ? fill(value, facts) : value).length > arg.text) errors.push(`${where}: text over ${arg.text} characters`);
  };

  const checkCall = (node: Comp) => {
    if (node.name === "Mutation") mutations++;
    if (node.name === "Mutation" || node.name === "Action" || node.name === "Run") return; // shapes checked below
    const spec = ARGS[node.name];
    if (!spec) return void errors.push(`unknown component "${node.name}"`);
    if (node.args.length !== spec.length) errors.push(`${node.name}: takes ${spec.length} arguments`);
    if (ANSWER_KIND[node.name]) answers.push(node);
    if (node.name === "WarpedNumber") warped.push(str(node.args[0]));
    spec.forEach((arg, i) => {
      const value = node.args[i];
      const where = node.name;
      if (arg === "set") {
        if (!sets.has(str(value) ?? "")) errors.push(`${where}: unknown set ${JSON.stringify(str(value))}`);
      } else if (arg === "fact") {
        if (!factIds.has(str(value) ?? "")) errors.push(`${where}: unknown fact ${JSON.stringify(str(value))}`);
      } else if (arg === "body") {
        const items = value?.k === "Arr" ? value.els.map(resolve) : [];
        if (!items.length || items.some((item) => item?.k !== "Comp" || !BODY.has(item.name))) {
          errors.push(`${where}: body must list body components`);
        }
      } else if (arg === "binding") {
        if (value?.k !== "StateRef") errors.push(`${where}: the answer must be a $binding`);
      } else if (arg === "tiles") {
        const tiles = value?.k === "Arr" ? value.els.map(str) : [];
        if (!tiles.length || tiles.includes(null)) errors.push(`${where}: tiles must be a list of fact ids`);
        if (new Set(tiles).size !== tiles.length) errors.push(`${where}: a tile appears twice`);
        if (tiles.length < 2 || tiles.length > 9) errors.push(`${where}: two to nine tiles`);
        for (const id of tiles) {
          if (id !== null && !inSet(id, [plan.target, ...plan.decoys])) errors.push(`${where}: tile "${id}" is in no target or decoy set`);
        }
        const target = tiles.filter((id) => id !== null && inSet(id, [plan.target])).length;
        const decoys = tiles.filter((id) => id !== null && inSet(id, plan.decoys)).length;
        if (target < Math.max(plan.minTarget, 1)) errors.push(`${where}: fewer target tiles than the plan's ${plan.minTarget}`);
        if (decoys < plan.minDecoys) errors.push(`${where}: fewer decoy tiles than the plan's ${plan.minDecoys}`);
      } else if (typeof arg === "object" && "range" in arg) {
        const n = value?.k === "Num" ? value.v : NaN;
        if (!(n >= arg.range[0] && n <= arg.range[1])) errors.push(`${where}: number must be ${arg.range.join(" to ")}`);
      } else if (typeof arg === "object") {
        const text = str(value);
        if (text === null) errors.push(`${where}: text must be a plain string`);
        else checkText(text, arg, where);
      }
    });
  };

  for (const { expr } of statements) {
    walkAST(expr, (node) => {
      if (node.k === "Comp") checkCall(node);
      else if (node.k === "StateRef") stateRefs.add(node.n);
      else if (!["Str", "Num", "Arr", "Obj", "Ref"].includes(node.k)) errors.push(`expression "${node.k}" is not allowed`);
    });
  }

  // One answer component of an allowed kind, wired exactly as the canonical shape.
  const [answer] = answers;
  const kind = answer && ANSWER_KIND[answer.name];
  if (answers.length !== 1 || !kind) {
    errors.push(`exactly one answer component (TileGrid, NumberEntry or TypeBack), found ${answers.length}`);
  } else {
    if (!plan.kinds.includes(kind)) errors.push(`${answer.name}: kind ${kind} is not in the plan`);
    const binding = kind === "select-all" ? BINDING.picked : BINDING.typed;
    const expected = [binding.state, "answer", "root"];
    for (const { id, expr } of statements) {
      if (!expected.includes(id) && !(expr.k === "Comp" && BODY.has(expr.name))) errors.push(`unexpected statement "${id}"`);
    }
    if (mutations !== 1) errors.push("exactly one Mutation, the answer");
    if (JSON.stringify(byId.get(binding.state)) !== binding.empty) errors.push(`${binding.state} must start empty`);
    if (JSON.stringify(byId.get("answer")) !== binding.mutation) errors.push(`answer must be ${binding.mutation.replace(/"/g, "'")}`);
    if ([...stateRefs].some((n) => n !== binding.state)) errors.push(`the only $binding is ${binding.state}`);
    const root = byId.get("root");
    const args = root?.k === "Comp" ? root.args : [];
    if (JSON.stringify(args[3]) !== SUBMIT || JSON.stringify(args[4]) !== RESULT) {
      errors.push("Challenge must end with Action([@Run(answer)]), answer");
    }
    if (kind === "type-number" && !warped.length) errors.push(`type-number needs WarpedNumber("${plan.target}", …)`);
    if (kind === "type-back" && str(answer.args[0]) !== plan.typeBack) errors.push(`TypeBack must ask for "${plan.typeBack}"`);
  }
  if (warped.some((setId) => setId !== plan.target)) errors.push("WarpedNumber shows the target set only");

  if (errors.length || !answer) return { ok: false, errors: errors.length ? errors : ["no answer component"] };
  const root = byId.get("root");
  const consequence = (root?.k === "Comp" && str(root.args[1])) || "";
  if (kind === "select-all") return { ok: true, choice: { kind, tiles: (answer.args[0] as Extract<ASTNode, { k: "Arr" }>).els.map((e) => str(e)!) }, consequence };
  if (kind === "type-number") return { ok: true, choice: { kind, set: plan.target }, consequence };
  return { ok: true, choice: { kind: "type-back", fact: str(answer.args[0])! }, consequence };
}
