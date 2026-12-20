/**
 * Thin wrapper around the Claude API for research, writing and support. Never used for money or stock decisions.
 * Without ANTHROPIC_API_KEY (test mode) callers fall back to deterministic templates.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { audit } from "./audit";

export const LLM_MODEL = process.env.LLM_MODEL ?? "claude-opus-5-5";
export const llmAvailable = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic());

/** Ask for JSON that matches a Zod schema. Returns null on refusal or parse failure (callers must handle it). */
export async function llmJson<T extends z.ZodType>(agent: string, system: string, user: string, schema: T, effort: "low" | "medium" | "high" = "medium"): Promise<z.infer<T> | null> {
  if (!llmAvailable()) return null;
  try {
    const res = await getClient().messages.parse({
      model: LLM_MODEL,
      max_tokens: 16000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort, format: zodOutputFormat(schema) },
    });
    await audit(`agent:${agent}`, "llm.call", undefined, { model: LLM_MODEL, in: res.usage.input_tokens, out: res.usage.output_tokens, stop: res.stop_reason });
    if (res.stop_reason === "refusal") return null;
    return (res.parsed_output ?? null) as z.infer<T> | null;
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) await audit(`agent:${agent}`, "llm.rate_limited");
    else if (e instanceof Anthropic.APIError) await audit(`agent:${agent}`, "llm.error", undefined, { status: e.status, message: e.message });
    else await audit(`agent:${agent}`, "llm.error", undefined, { message: (e as Error).message });
    return null;
  }
}
