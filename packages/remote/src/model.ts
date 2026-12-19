// The model stream of the screen step: Claude through the official SDK, one attempt, no retry.
import Anthropic from "@anthropic-ai/sdk";

export const SCREEN_MODEL = "claude-sonnet-5-5";
export const SCREEN_MAX_TOKENS = 900;

/**
 * Streams one challenge screen (SPEC §2 "Model"). Thinking is off (`between_tools` is Sonnet 5.5's
 * thinking-off mode) and effort low, so the first tile comes fast; the system prompt is fixed text
 * and cached. Server-side fallback answers a declined request with the model the API picks.
 * Calls `onDelta` with each new piece of text and resolves with the whole program. Rejects on an API
 * error, on abort and on any end other than `end_turn` (a cut-off program never passes lint anyway).
 */
export async function streamScreen(
  p: { system: string; user: string },
  onDelta: (text: string) => void,
  signal: AbortSignal,
): Promise<string> {
  const client = new Anthropic({ maxRetries: 0 }); // the key comes from ANTHROPIC_API_KEY
  const stream = client.beta.messages.stream(
    {
      model: SCREEN_MODEL,
      max_tokens: SCREEN_MAX_TOKENS,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "between_tools" },
      output_config: { effort: "low" },
      system: [{ type: "text", text: p.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: p.user }],
    },
    { signal },
  );
  let text = "";
  for await (const event of stream) {
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      text += event.delta.text;
      onDelta(event.delta.text);
    }
  }
  const message = await stream.finalMessage();
  if (message.stop_reason !== "end_turn") throw new Error(`model answer ended with ${message.stop_reason}`);
  return text;
}
