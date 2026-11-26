// Claude via the Anthropic SDK. Structured output goes through a single forced tool call, so the reply always
// parses. Without ANTHROPIC_API_KEY, `available` is false and callers use their templates.
import Anthropic from "@anthropic-ai/sdk";
import type { Settings } from "../config.ts";

export interface Usage { calls: number; input: number; output: number }

export class Claude {
  readonly client: Pick<Anthropic, "messages"> | null;
  readonly usage: Usage = { calls: 0, input: 0, output: 0 };
  constructor(private s: Settings, client?: Pick<Anthropic, "messages"> | null) {
    this.client = client !== undefined ? client : s.anthropicKey ? new Anthropic({ apiKey: s.anthropicKey }) : null;
  }
  get available() { return this.client !== null; }

  /** Ask for an object matching `schema` (a JSON schema). Returns null without a key. */
  async structured<T>(opts: { system: string; prompt: string; name: string; description: string; schema: Record<string, unknown>;
                              model?: "smart" | "fast"; maxTokens?: number }): Promise<T | null> {
    if (!this.client) return null;
    const model = opts.model === "fast" ? this.s.fastModel : this.s.smartModel;
    const res = await this.client.messages.create({
      model, max_tokens: opts.maxTokens ?? 1200, system: opts.system,
      messages: [{ role: "user", content: opts.prompt }],
      tools: [{ name: opts.name, description: opts.description, input_schema: opts.schema as Anthropic.Tool.InputSchema }],
      tool_choice: { type: "tool", name: opts.name },
    });
    this.usage.calls++;
    this.usage.input += res.usage?.input_tokens ?? 0;
    this.usage.output += res.usage?.output_tokens ?? 0;
    const block = res.content.find((b) => b.type === "tool_use");
    return block && block.type === "tool_use" ? (block.input as T) : null;
  }
}
