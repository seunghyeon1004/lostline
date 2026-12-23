// Claude, for a runtime that speaks the OpenAI chat format: the translation in both
// directions, and the call itself with Anthropic's own client.
export const MODEL = "claude-haiku-5-5";
export const MODEL_NAME = "Claude Haiku 5.5";
// US dollars for one token, in a prompt of up to 100,000 tokens. See claude.com/pricing.
const PRICE = { input: 0.10 / 1e6, output: 0.50 / 1e6 };
// For the thinking and the reply. A reply has about 300.
const MAX_TOKENS = 2000;
// The longest request that Claude gets, in bytes. A token has at least one, so this also
// keeps a prompt far below the 100,000 tokens where the price goes up.
export const MAX_BYTES = 60_000;
// About the most that one request costs. A token has some four bytes in English, two in Korean.
export const MOST_IT_COSTS = (MAX_BYTES / 2) * PRICE.input + MAX_TOKENS * PRICE.output;
// The runtime sends only the text of earlier turns. Without this note Claude takes back what
// it said there in one of three conversations, because it sees no source for it.
const NOTE = "The tool calls and results of earlier turns were removed from this conversation to save space. Your answers in those turns were written from real results.";

let client;

/**
 * Ask Claude for the next reply.
 *
 * :param prompt: What toClaude made of a chat request.
 * :param apiKey: The site's Anthropic API key.
 * :return: {reply, dollars}: the reply for the runtime, or null when Claude gave none that
 *   can be used, and what the request cost.
 * :raises Error: When Claude did not answer. It has a status if Anthropic refused.
 */
export async function askClaude(prompt, apiKey) {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  // A reply takes about 1.5 seconds. The visitor waits, so one more try is all it gets.
  client ||= new Anthropic({ apiKey, timeout: 10_000, maxRetries: 1 });
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    // Without thinking it took back earlier answers in 5 of 60 test conversations, with it in none.
    thinking: { type: "adaptive" },
    output_config: { effort: "low" },
    ...prompt,
  });
  const { input_tokens: read, output_tokens: written } = message.usage;
  return { reply: fromClaude(message), dollars: read * PRICE.input + written * PRICE.output };
}

/**
 * Turn a chat request from the OpenAI format into Claude's. Turns must alternate and the
 * first must be the visitor's, so messages of one side in a row become one turn. The format
 * has no place for Claude's thinking, so an earlier step comes without it. A tool's result
 * stays text: nobody can make Claude open a document at this site's cost.
 */
export function toClaude({ messages: [{ content: system }, ...rest], tools = [] }) {
  const messages = [];
  const add = (role, block) => {
    if (messages.at(-1)?.role === role) messages.at(-1).content.push(block);
    else if (messages.length || role === "user") messages.push({ role, content: [block] });
  };
  for (const { role, content, tool_calls: calls = [], tool_call_id: id } of rest) {
    if (role === "tool") {
      add("user", { type: "tool_result", tool_use_id: id, content: String(content) });
      continue;
    }
    if (content) add(role, { type: "text", text: content });
    for (const call of calls) add(role, { type: "tool_use", id: call.id, name: call.function.name, input: JSON.parse(call.function.arguments) });
  }
  return {
    system: `${system}\n\n${NOTE}`,
    messages,
    tools: tools.map(({ function: { name, description, parameters } }) => ({ name, description, input_schema: parameters })),
  };
}

/** Claude's message as a reply for the runtime, or null if it is refused, cut off or empty. */
export function fromClaude({ content, stop_reason: reason }) {
  const calls = content.filter(({ type }) => type === "tool_use").map(({ id, name, input }) => ({ id, name, arguments: input }));
  if (reason === "tool_use" && calls.length) return { toolCalls: calls };
  const text = content.filter(({ type }) => type === "text").map(block => block.text).join("").trim();
  return reason === "end_turn" && text ? { content: text } : null;
}
