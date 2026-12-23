// The model that answers visitors who bring no AI key, on this site's own pages. It speaks
// the OpenAI chat format at <site>/api/ai/v1.
//
// The site pays for Claude, up to a daily allowance. When Claude cannot answer, because no
// key is set, the allowance is used up or the request fails, the scripted demo does. It
// reads the same prompts and tool results, so it can take over in the middle of a
// conversation. Such a reply is marked, and the page tells the visitor.
//
// Claude is asked only for this site's agents: a prompt has to start with the exact
// instructions of one of them. Anything else, such as a desk that has changed its agent's
// instructions, gets the script and costs nothing. Nothing here keeps or logs a message.
import { askClaude, MAX_BYTES, MODEL, MOST_IT_COSTS, toClaude } from "./claude-chat.js";
import { DEMO_MODEL, reply } from "./demo-model.js";
import { isFromAnotherSite, visitorKey } from "./requests.js";

// The longest request that the script reads, in bytes.
const MAX_BODY = 400_000;
// In characters. The runtime adds about 2,100 of its own to an agent's instructions.
const MAX_ADDED = 3_000;

/**
 * Make the two functions of <site>/api/ai/v1.
 *
 * :param options: {agents, allowance, ask, getKey}. agents are the instructions of the
 *   agents that run on this site's model. getKey() gives the site's Anthropic API key.
 * :return: {answer, models}: POST chat/completions and GET models.
 */
export function createSiteModel({ agents, allowance, ask = askClaude, getKey = () => process.env.SITE_AI_KEY }) {
  const isOurs = prompt => agents.some(text => prompt.startsWith(text) && prompt.length < text.length + MAX_ADDED);
  // Once Anthropic says that a key is not valid, it stays so.
  let refusedKey = null;
  const workingKey = () => (getKey() === refusedKey ? null : getKey());

  /** Claude's reply, null when Claude gave none, or undefined when Claude was not asked. */
  async function claudesReply(request, chat, size) {
    const key = workingKey();
    const fromOurPage = request.headers.get("sec-fetch-site") === "same-origin";
    if (!key || !fromOurPage || size > MAX_BYTES || !isOurs(String(chat.messages[0]?.content))) return undefined;
    const prompt = toClaude(chat);
    // Without the cache nobody can count, so nobody spends.
    const settle = await allowance.take(visitorKey(request, key), MOST_IT_COSTS).catch(() => null);
    if (!settle) return undefined;
    let cost = MOST_IT_COSTS;
    try {
      const answer = await ask(prompt, key);
      cost = answer.dollars;
      return answer.reply;
    } catch (error) {
      console.error(`Claude did not answer: ${error.status || error.name}`);
      // A refused request costs nothing. After a timeout nobody knows, so it counts.
      if (error.status) cost = 0;
      if (error.status === 401) refusedKey = key;
      return null;
    } finally {
      await settle(cost).catch(() => {});
    }
  }

  return {
    async answer(request) {
      const refuse = (status, message) => Response.json({ error: { message, code: status } }, { status });
      if (isFromAnotherSite(request)) return refuse(403, "This model only answers this site's own pages.");
      const text = await request.text();
      const size = Buffer.byteLength(text);
      if (size > MAX_BODY) return refuse(413, "This conversation is too long. Start a new chat.");
      let scripted;
      let real;
      try {
        const chat = JSON.parse(text);
        // The script comes first. It costs nothing, and what it cannot read is not a chat.
        scripted = reply(chat);
        real = await claudesReply(request, chat, size);
      } catch {
        return refuse(400, "Send a chat in the OpenAI format.");
      }
      // The model's name also tells the page when Claude has read a chat and not answered.
      const model = real ? MODEL : `${DEMO_MODEL}${real === null ? `, after ${MODEL}` : ""}`;
      return new Response(toSse(real || scripted, model), {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          // The runtime's word for a reply that no AI model wrote.
          ...(!real && { "X-Nsdeploy-LLM-Route": "mock" }),
        },
      });
    },

    /** Who would answer this visitor now. */
    async models(request) {
      const key = workingKey();
      const left = key ? await allowance.left(visitorKey(request, key)).catch(() => 0) : 0;
      const real = left >= MOST_IT_COSTS;
      const data = [{ id: real ? MODEL : DEMO_MODEL, object: "model", scripted: !real }];
      return Response.json({ object: "list", data }, { headers: { "Cache-Control": "no-store" } });
    },
  };
}

/** Turn a reply into an OpenAI-style server-sent-events body. */
export function toSse(answer, model) {
  const chunk = (delta, finish_reason = null) => ({ id: "chatcmpl-lostline", object: "chat.completion.chunk", created: 0, model, choices: [{ index: 0, delta, finish_reason }] });
  const chunks = answer.toolCalls
    ? [
      chunk({ role: "assistant", tool_calls: answer.toolCalls.map(({ id = `call_${crypto.randomUUID().slice(0, 8)}`, name, arguments: args }, index) => ({ index, id, type: "function", function: { name, arguments: JSON.stringify(args) } })) }),
      chunk({}, "tool_calls"),
    ]
    : [chunk({ role: "assistant", content: answer.content }), chunk({}, "stop")];
  return `${chunks.map(entry => `data: ${JSON.stringify(entry)}\n\n`).join("")}data: [DONE]\n\n`;
}
