// A deterministic stand-in for an LLM, for end-to-end runs without a provider key.
//
// It answers OpenAI-style /chat/completions requests the way a careful small model would
// for the Lostline flow: it reads the system prompt to know which agent it is (Lostline's
// front agent, its report writer, or a desk's agent running as a partner), reads the
// conversation and tool results, and returns tool calls or a final answer. It only ever
// uses facts from tool results, so a run proves the real runtime, the real consent cards,
// the real desk bridges and the real desk servers work together.

const ITEM = /\b([A-Z]{3}-[A-Z2-9]{4})\b/;
const TOKEN = /\b([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})\b/;
const REQUEST_ID = /\b([A-Z]{3}-R-[A-Z2-9]{6})\b/;

function text(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(p => p.text || "").join("");
  return "";
}

function call(name, args) {
  return { toolCalls: [{ name, arguments: args }] };
}

function answer(content) {
  return { content };
}

function turnMessages(messages) {
  let last = -1;
  messages.forEach((m, i) => {
    if (m.role === "user") last = i;
  });
  return { user: last >= 0 ? text(messages[last].content) : "", after: messages.slice(last + 1), before: messages.slice(0, Math.max(0, last)) };
}

function toolResults(after) {
  return after.filter(m => m.role === "tool").map(m => unwrap(text(m.content)));
}

// A partner or specialist answer arrives as {"cruse":1,"text":...}; use its text.
function unwrap(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.text === "string" && parsed.cruse) return parsed.text;
  } catch {}
  return raw;
}

function parseResult(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed.result ?? parsed;
  } catch {
    return null;
  }
}

function deskToolFor(itemRef, tools) {
  const prefix = itemRef.slice(0, 3);
  const map = { AIR: "calder_airport_desk", MET: "calder_metro_desk", STA: "riverside_stadium_desk", CAB: "bluecab_desk" };
  return tools.find(t => t === map[prefix]);
}

/**
 * Decide the next reply.
 *
 * :param body: The chat/completions request body.
 * :return: {content} or {toolCalls: [{name, arguments}]}.
 */
export function policy(body) {
  const system = text(body.messages.find(m => m.role === "system")?.content);
  const tools = (body.tools || []).map(t => t.function.name);
  const { user, after, before } = turnMessages(body.messages);
  const results = toolResults(after);

  if (/You help the Lostline assistant turn/.test(system)) {
    return reportWriter(user, results);
  }
  if (/You are the assistant on Lostline/.test(system)) {
    return front(user, results, before, tools, after);
  }
  if (/lost-property desk of/.test(system)) {
    return desk(user, results);
  }
  return answer("I can only help with lost items.");
}

function reportWriter(request, results) {
  if (results.length === 0) return call("website_get_lostline_state", {});
  if (results.length === 1) {
    const state = parseResult(results[0]);
    const lower = request.toLowerCase();
    const category = ["backpack", "suitcase", "phone", "umbrella", "wallet", "keys"].find(c => lower.includes(c)) || "backpack";
    const colours = ["blue", "black", "red", "green", "grey", "silver"].filter(c => lower.includes(c));
    const day = lower.includes("today") ? state.today : state.yesterday;
    const routeWords = { airport: "airport", metro: "metro", stadium: "stadium", cab: "cab", taxi: "cab" };
    const route = [...new Set(Object.entries(routeWords).filter(([w]) => lower.includes(w)).map(([, k]) => k))];
    const places = /line \d/i.exec(request) ? [/line \d/i.exec(request)[0].replace(/^l/, "L")] : [];
    return call("website_save_report", { category, colours, lost_from: day, lost_to: day, route, places });
  }
  const saved = parseResult(results[1]);
  if (!saved?.ok) return answer(`The report was refused: ${saved?.reason || "unknown reason"}.`);
  return answer(`Saved. desks_to_ask: ${JSON.stringify(saved.desks_to_ask)}`);
}

function front(user, results, before, tools, after) {
  const lower = user.toLowerCase();
  // 1. A new lost-item report.
  if (/\blost\b/.test(lower) && !ITEM.test(user)) {
    if (results.length === 0) return call("report_writer", { request: user });
    const writer = results[0];
    const listed = /desks_to_ask: (\[.*\])/s.exec(writer);
    if (!listed) return answer(`I could not save the report: ${writer}`);
    const desks = JSON.parse(listed[1]);
    const askedAlready = after.some(m => m.role === "assistant" && (m.tool_calls || []).some(t => t.function.name.endsWith("_desk")));
    if (!askedAlready) {
      return { toolCalls: desks.filter(d => tools.includes(d.tool)).map(d => ({ name: d.tool, arguments: { request: d.request } })) };
    }
    const lines = [];
    for (const raw of results.slice(1)) {
      const t = raw;
      for (const m of t.matchAll(/MATCH (\S+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^\n"]+)/g)) {
        lines.push(`- ${m[2].trim()} (${m[1]}), found ${m[3].trim()} at ${m[4].trim()}. Question: ${m[5].trim()}`);
      }
      if (/declined/i.test(t)) lines.push("- One desk was not contacted: you declined.");
    }
    if (!lines.length) return answer("No desk on your route has a matching item yet.");
    return answer(`Here is what the desks found:\n${lines.join("\n")}\nIf one is yours, answer its question in your own words.`);
  }
  // 2. Booking a return after verification.
  if (/\bbook\b/.test(lower)) {
    const history = before.map(m => text(m.content)).join("\n");
    const token = [...history.matchAll(new RegExp(TOKEN, "g"))].at(-1)?.[1];
    const item = [...history.matchAll(/VERIFIED (\S+)/g)].at(-1)?.[1];
    if (!token || !item) return answer("I need a verified item first.");
    if (results.length === 0) return call(deskToolFor(item, tools), { request: `RETURN item=${item} token=${token}` });
    const id = REQUEST_ID.exec(results[0]);
    return answer(id ? `Return booked. Request number ${id[1]}.` : `The desk did not book it: ${results[0].slice(0, 300)}`);
  }
  // 3. An answer to an item's question.
  const item = ITEM.exec(user)?.[1];
  if (item) {
    const ownerWords = user.split(":").slice(1).join(":").trim() || user;
    if (results.length === 0) return call(deskToolFor(item, tools), { request: `VERIFY item=${item} answer=${ownerWords}` });
    const raw = results[0];
    const token = TOKEN.exec(raw);
    if (token) return answer(`VERIFIED ${item}. Claim token ${token[1]}. Shall I book the return?`);
    return answer(`Not verified: ${raw.slice(0, 200)}`);
  }
  return answer("Tell me what you lost, its colour, when and where.");
}

function desk(request, results) {
  const command = request.trim().split(/\s+/)[0];
  const fields = {};
  for (const m of request.matchAll(/(\w+)=([^=]*?)(?=\s+\w+=|$)/g)) fields[m[1]] = m[2].trim();
  if (command === "SEARCH") {
    if (!results.length) {
      const args = { category: fields.category, lost_from: fields.from, lost_to: fields.to };
      if (fields.colours) args.colours = fields.colours.split(",");
      if (fields.zones) args.zones = fields.zones.split(",");
      return call("website_search_found", args);
    }
    const r = parseResult(results[0]);
    if (!r?.ok) return answer(`Search refused: ${r?.reason || results[0].slice(0, 200)}`);
    if (!r.matches.length) return answer("No matching item at this desk.");
    return answer(r.matches.map(m => `MATCH ${m.item_ref} | ${m.label} | ${m.found_day} | ${m.zone} | ${m.question}`).join("\n"));
  }
  if (command === "VERIFY") {
    if (!results.length) return call("website_verify_ownership", { item_ref: fields.item, answer: fields.answer });
    const r = parseResult(results[0]);
    if (r?.result === "verified") return answer(`Verified ${r.item_ref}. claim_token ${r.claim_token}. Pickup: ${r.pickup_options.map(p => p.label).join("; ")}`);
    return answer(`Result ${r?.result}: ${r?.note || r?.reason}`);
  }
  if (command === "RETURN") {
    if (!results.length) return call("website_request_return", { item_ref: fields.item, claim_token: fields.token });
    const r = parseResult(results[0]);
    if (r?.ok) return answer(`Booked. request_id ${r.request_id}, pickup ${r.pickup}. Bring: ${r.bring}`);
    return answer(`Not booked: ${r?.reason || results[0].slice(0, 200)}`);
  }
  return answer("This desk answers SEARCH, VERIFY and RETURN requests.");
}

/**
 * Turn a policy reply into an OpenAI-style server-sent-events body.
 */
export function toSse(reply, model) {
  const chunks = [];
  const base = { id: "chatcmpl-e2e", object: "chat.completion.chunk", created: 0, model };
  if (reply.toolCalls) {
    reply.toolCalls.forEach((t, index) => {
      chunks.push({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index, id: `call_${index}_${Math.random().toString(36).slice(2, 8)}`, type: "function", function: { name: t.name, arguments: JSON.stringify(t.arguments) } }] } }] });
    });
    chunks.push({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  } else {
    chunks.push({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: reply.content } }] });
    chunks.push({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  }
  return `${chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
}
