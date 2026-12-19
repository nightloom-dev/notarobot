// `notarobot hook`: the Claude Code PreToolUse hook for Bash (SPEC §3). Stdin JSON → classify →
// for risky commands a request to the daemon, held open until the human answers → one JSON object
// or nothing. Never throws: every failure on a risky command becomes a deny (INV-3, INV-7).
// Written by stream C.
import { text } from "node:stream/consumers";
import { z } from "zod";
import type { HookRequest, HookVerdict } from "../../../packages/api/src/index.ts";
import { classify, type ClassifyEnv } from "../../../packages/core/src/index.ts";

/** The PreToolUse input for a Bash call (SPEC §3). Unknown keys are dropped. */
export const PreToolUseInput = z.object({
  session_id: z.string(),
  cwd: z.string(),
  /** default | plan | acceptEdits | auto | dontAsk | bypassPermissions: we challenge in every mode. */
  permission_mode: z.string(),
  hook_event_name: z.literal("PreToolUse"),
  tool_name: z.literal("Bash"),
  tool_input: z.object({ command: z.string() }),
  tool_use_id: z.string(),
  /** Set when the call comes from a subagent. */
  agent_id: z.string().optional(),
});

/** The one object `hook` and `guard` may print (INV-7). Nothing at all is the other legal output. */
export const HookOutput = z.strictObject({
  hookSpecificOutput: z.strictObject({
    hookEventName: z.literal("PreToolUse"),
    permissionDecision: z.enum(["allow", "deny"]).optional(),
    permissionDecisionReason: z.string().optional(),
    additionalContext: z.string().optional(),
  }),
});
export type HookOutput = z.infer<typeof HookOutput>;

export const TAMPER = "The agent may not talk to its own captcha.";
export const NOT_RUNNING =
  "I'm Not a Robot is not running, so this irreversible command is blocked. The human can start it with `notarobot start`.";
export const UNREADABLE = "I'm Not a Robot could not read this hook input, so the command is blocked.";
/** Deny when the daemon errs, hangs or answers nonsense. */
export const noAnswer = (why: string) =>
  `I'm Not a Robot got no answer from its daemon (${why}), so this irreversible command is blocked.`;

/** Just under Claude Code's 600 s hook timeout, so the human reads our reason, not a timeout. */
export const DAEMON_WAIT_MS = 590_000;

export type HookDeps = { classify: typeof classify; timeoutMs: number };

const print = (o: Omit<HookOutput["hookSpecificOutput"], "hookEventName">) =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...o } });

/** A deny with the reason Claude reads. Shared with `guard`. */
export const deny = (reason: string) => print({ permissionDecision: "deny", permissionDecisionReason: reason });

/** Turns one PreToolUse input into what the hook prints: "" or one JSON object. */
export async function runHook(
  stdin: string,
  env: ClassifyEnv,
  deps: HookDeps = { classify, timeoutMs: DAEMON_WAIT_MS },
): Promise<string> {
  let input: z.infer<typeof PreToolUseInput>;
  try {
    input = PreToolUseInput.parse(JSON.parse(stdin));
  } catch {
    return deny(UNREADABLE);
  }
  try {
    const command = input.tool_input.command;
    const classified = deps.classify(command, input.cwd, env);
    if (classified.kind === "pass") return "";
    if (classified.kind === "tamper") return deny(TAMPER);
    const body: HookRequest = {
      sessionId: input.session_id,
      toolUseId: input.tool_use_id,
      agentId: input.agent_id,
      cwd: input.cwd,
      command,
      classified,
    };
    let verdict: HookVerdict;
    try {
      verdict = await askDaemon(body, env.port, deps.timeoutMs);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      return deny(code === "ECONNREFUSED" ? NOT_RUNNING : noAnswer(code ?? (err as Error).message));
    }
    if (verdict.verdict === "deny") return deny(verdict.reason);
    if (verdict.verdict === "allow")
      return print({ permissionDecision: "allow", permissionDecisionReason: verdict.reason, additionalContext: verdict.context });
    return verdict.context ? print({ additionalContext: verdict.context }) : "";
  } catch (err) {
    return deny(`I'm Not a Robot failed (${(err as Error).message}), so this command is blocked.`);
  }
}

/**
 * POST /hook/challenge on 127.0.0.1, held open until the daemon's verdict or `timeoutMs`. node:http,
 * not fetch: fetch gives up after 300 s without response headers, and a human may take longer.
 */
async function askDaemon(body: HookRequest, port: number, timeoutMs: number): Promise<HookVerdict> {
  // Loaded only on this path: an ordinary command stays fast (INV-4).
  const [{ request }, { HookVerdict }] = await Promise.all([
    import("node:http"),
    import("../../../packages/api/src/index.ts"),
  ]);
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, method: "POST", path: "/hook/challenge", headers: { "content-type": "application/json" } },
      (res) => {
        text(res)
          .then((answer) => {
            if (res.statusCode !== 200) throw new Error(`HTTP ${res.statusCode}`);
            const verdict = HookVerdict.safeParse(JSON.parse(answer));
            if (!verdict.success) throw new Error("not a verdict");
            resolve(verdict.data);
          })
          .catch(reject);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("timed out")), timeoutMs);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
