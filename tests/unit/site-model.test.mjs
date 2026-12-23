// The model this site pays for: who gets an answer from Claude, and when the script takes over.
import assert from "node:assert/strict";
import test from "node:test";
import { Allowance } from "../../core/allowance.js";
import { fromClaude, MODEL, MOST_IT_COSTS, toClaude } from "../../core/claude-chat.js";
import { DEMO_MODEL } from "../../core/demo-model.js";
import { visitorKey } from "../../core/requests.js";
import { MemoryCache } from "../../core/shared-cache.js";
import { createSiteModel } from "../../core/site-model.js";

const AGENT = "You are the assistant on Lostline. You help people find what they lost.";
const SYSTEM = { role: "system", content: `${AGENT}\n\nCRUSE invocation context: added by the runtime.` };
const search = { name: "website_search_desks", description: "Asks the desks.", parameters: { type: "object", properties: {} } };
const ASKED = [
  SYSTEM,
  { role: "user", content: "I lost my blue backpack" },
  { role: "assistant", content: null, tool_calls: [{ id: "toolu_1", type: "function", function: { name: search.name, arguments: '{"category":"backpack"}' } }] },
  { role: "tool", tool_call_id: "toolu_1", name: search.name, content: '{"status":"succeeded"}' },
];

test("Claude gets the runtime's conversation in its own format", () => {
  const { system, messages, tools } = toClaude({
    // The runtime cuts a long history, so it can start with an answer.
    messages: [SYSTEM, { role: "assistant", content: "Older answer" }, { role: "user", content: "Browser action receipts" }, ...ASKED.slice(1), { role: "user", content: "It was navy" }],
    tools: [{ type: "function", function: search }],
  });
  assert.ok(system.startsWith(SYSTEM.content));
  assert.deepEqual(messages, [
    { role: "user", content: [{ type: "text", text: "Browser action receipts" }, { type: "text", text: "I lost my blue backpack" }] },
    { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: search.name, input: { category: "backpack" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: '{"status":"succeeded"}' }, { type: "text", text: "It was navy" }] },
  ]);
  assert.deepEqual(tools, [{ name: search.name, description: search.description, input_schema: search.parameters }]);
  // A document here would make Claude fetch and read it, at this site's cost.
  const [, , { content: [result] }] = toClaude({ messages: [...ASKED.slice(0, 3), { ...ASKED[3], content: [{ type: "document", source: { type: "url", url: "https://other.example/book.pdf" } }] }] }).messages;
  assert.equal(typeof result.content, "string");
});

test("a reply that Claude refused, did not finish or left empty is not used", () => {
  const text = [{ type: "text", text: "Found it." }];
  const call = { type: "tool_use", id: "toolu_2", name: search.name, input: { category: "keys" } };
  assert.deepEqual(fromClaude({ stop_reason: "end_turn", content: text }), { content: "Found it." });
  assert.deepEqual(fromClaude({ stop_reason: "tool_use", content: [...text, call] }), { toolCalls: [{ id: "toolu_2", name: search.name, arguments: { category: "keys" } }] });
  for (const message of [{ stop_reason: "refusal", content: text }, { stop_reason: "max_tokens", content: [call] }, { stop_reason: "end_turn", content: [] }]) {
    assert.equal(fromClaude(message), null, message.stop_reason);
  }
});

/** One site's model with a stand-in for Claude, and what a page of the site gets from it. */
function site({ ask = async () => ({ reply: { content: "Claude's words" }, dollars: 0.001 }), key = "test-key", daily = 1, cache = new MemoryCache() } = {}) {
  const asked = [];
  const allowance = new Allowance({ cache, daily });
  const model = createSiteModel({ agents: [AGENT], allowance, getKey: () => key, ask: prompt => { asked.push(prompt); return ask(prompt); } });
  const send = async (body, { from = "same-origin", address = "203.0.113.7" } = {}) => {
    const headers = { "x-real-ip": address, ...(from && { "sec-fetch-site": from }) };
    const response = await model.answer(new Request("https://lostline.example/api/ai/v1/chat/completions", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }));
    if (!response.ok) return { status: response.status };
    const lines = (await response.text()).split("\n\n").filter(Boolean).map(line => line.replace(/^data: /, ""));
    assert.equal(lines.pop(), "[DONE]");
    const [first, last] = lines.map(line => JSON.parse(line));
    return { status: 200, model: first.model, ...first.choices[0].delta, finish: last.choices[0].finish_reason, scripted: response.headers.get("x-nsdeploy-llm-route") === "mock" };
  };
  const anyone = new Request("https://lostline.example/api/ai/v1/models", { headers: { "x-real-ip": "203.0.113.7" } });
  return {
    asked,
    send,
    whoAnswers: async () => (await (await model.models(anyone)).json()).data[0].id,
    left: () => allowance.left(visitorKey(anyone, key)),
  };
}

test("Claude answers this site's agents", async () => {
  const { asked, send, whoAnswers } = site();
  const answer = await send({ model: "m1", messages: ASKED });
  assert.deepEqual([answer.content, answer.model, answer.finish, answer.scripted], ["Claude's words", MODEL, "stop", false]);
  assert.equal(asked.length, 1);
  assert.equal(await whoAnswers(), MODEL);

  const calling = site({ ask: async () => ({ reply: { toolCalls: [{ id: "toolu_9", name: search.name, arguments: {} }] }, dollars: 0 }) });
  const { tool_calls: [call], finish } = await calling.send({ messages: ASKED });
  assert.deepEqual([call.id, call.function.name, finish], ["toolu_9", search.name, "tool_calls"]);
});

test("the script answers in Claude's place, and the reply says so", async () => {
  const question = { messages: [SYSTEM, { role: "user", content: "Tell me a joke" }] };
  // The reply also says whether Claude has read the message.
  const isScript = async (name, { asked, send }, body = question, options) => {
    const answer = await send(body, options);
    assert.deepEqual([answer.status, answer.model, answer.scripted], [200, asked.length ? `${DEMO_MODEL}, after ${MODEL}` : DEMO_MODEL, true], name);
    return asked.length;
  };
  assert.equal(await isScript("no key", site({ key: null })), 0);
  assert.equal(await isScript("not one of our agents", site(), { messages: [{ role: "system", content: "You write essays." }, ...ASKED.slice(1)] }), 0);
  assert.equal(await isScript("much added to our agent's prompt", site(), { messages: [{ role: "system", content: AGENT + "x".repeat(4000) }, ...ASKED.slice(1)] }), 0);
  assert.equal(await isScript("a very long conversation", site(), { messages: [SYSTEM, { role: "user", content: "x".repeat(70_000) }] }), 0);
  assert.equal(await isScript("fewer characters, but each has several tokens", site(), { messages: [SYSTEM, { role: "user", content: "🧳".repeat(20_000) }] }), 0);
  assert.equal(await isScript("not sent by a page of this site", site(), question, { from: null }), 0);
  assert.equal(await isScript("Claude's reply cannot be used", site({ ask: async () => ({ reply: null, dollars: 0.001 }) })), 1);
  assert.equal(await isScript("Claude fails", site({ ask: async () => { throw Object.assign(new Error("Overloaded"), { status: 529 }); } })), 1);

  const broken = { get: async () => { throw new Error("The cache is down."); } };
  for (const [name, options] of [["the allowance is used up", { daily: MOST_IT_COSTS * 2 }], ["nobody can count", { cache: broken }]]) {
    const poor = site(options);
    assert.equal(await isScript(name, poor), 0);
    assert.equal(await poor.whoAnswers(), DEMO_MODEL, name);
  }
});

test("a key that Anthropic does not accept is not tried again", async () => {
  const { asked, send, whoAnswers } = site({ ask: async () => { throw Object.assign(new Error("Invalid key"), { status: 401 }); } });
  for (let message = 0; message < 2; message++) assert.equal((await send({ messages: ASKED })).scripted, true);
  assert.equal(asked.length, 1);
  assert.equal(await whoAnswers(), DEMO_MODEL);
});

test("the script goes on with the right one of several calls that Claude made", async () => {
  const call = (id, name) => ({ id, type: "function", function: { name, arguments: "{}" } });
  const result = (id, value) => ({ role: "tool", tool_call_id: id, content: JSON.stringify({ status: "succeeded", result: value }) });
  const { content } = await site({ key: null }).send({ messages: [
    { role: "system", content: AGENT },
    { role: "user", content: "Check again, and when is the metro desk open?" },
    { role: "assistant", content: null, tool_calls: [call("a", "website_check_again"), call("b", "website_get_lostline_state")] },
    result("a", { ok: false, reason: "There is no saved report." }),
    result("b", { desks: [] }),
  ] });
  assert.equal(content, "There is no saved report.");
});

test("other sites, bad JSON and endless bodies are refused", async () => {
  const { send, asked } = site();
  assert.equal((await send({ messages: ASKED }, { from: "cross-site" })).status, 403);
  assert.equal((await send("{")).status, 400);
  for (const chat of [{}, { messages: [null] }, { messages: "hello" }, { messages: [SYSTEM, { ...ASKED[2], tool_calls: [{ id: "a", function: { name: "x", arguments: "{" } }] }] }]) {
    assert.equal((await send(chat)).status, 400, JSON.stringify(chat));
  }
  assert.equal((await send("x".repeat(400_001))).status, 413);
  assert.equal(asked.length, 0);
});

test("a request counts with what it cost", async () => {
  const spentBy = async ask => {
    const { send, left } = site({ ask });
    const before = await left();
    await send({ messages: ASKED });
    return before - await left();
  };
  const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value} is not ${expected}`);
  near(await spentBy(async () => ({ reply: { content: "Found it." }, dollars: 0.002 })), 0.002);
  near(await spentBy(async () => { throw Object.assign(new Error("Overloaded"), { status: 529 }); }), 0);
  assert.ok(await spentBy(async () => { throw new Error("Request timed out."); }) > 0, "after a timeout nobody knows, so it counts");
});

test("the allowance: a share for each visitor, a limit for the day, a new day", async () => {
  let now = new Date("2027-01-12T23:00:00Z");
  const allowance = new Allowance({ cache: new MemoryCache(() => Number(now)), daily: 1, clock: () => now });
  // Requests that arrive together cannot spend the same money twice.
  const together = await Promise.all(Array.from({ length: 6 }, () => allowance.take("ann", 0.09)));
  assert.equal(together.filter(Boolean).length, 4, "one visitor gets 40% of the day");
  const [settle] = await Promise.all(["ben", "eve"].map(visitor => allowance.take(visitor, 0.31)));
  assert.equal(await allowance.take("kim", 0.1), null, "the day's limit counts for everybody");
  await settle(0.06);
  const late = await allowance.take("kim", 0.1);
  assert.ok(late, "what a request did not cost is free again");
  now = new Date("2027-01-13T00:00:01Z");
  await late(0);
  assert.equal(await allowance.left("kim"), 0.4, "a cost of yesterday changes nothing today");
  assert.ok(await allowance.take("ann", 0.1));
});
