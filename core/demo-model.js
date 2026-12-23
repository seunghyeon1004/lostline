// Lostline's scripted demo model: it lets a visitor try the whole site before adding a key.
//
// It is not an AI model, and both the page and the runtime's badge say so. It reads the same
// prompts, tools and tool results that a model would get and answers by fixed rules, so
// everything around it is real: the agents, the consent cards, and each desk's bridge,
// window and server. It keeps and logs nothing.
//
// It speaks the OpenAI chat format at <site>/api/demo/v1. There is no CORS header, so only
// this site's own pages can use it.
import { CATEGORIES } from "./catalog.js";
import { categoryFromWords, coloursFromWords, daysFromWords } from "./words.js";

export const DEMO_MODEL = "lostline-scripted-demo";
/** How the script opens its answer after a no to every desk. tools/check-live.mjs looks for it. */
export const NOBODY_ASKED = "You said no to every desk, so nobody was asked.";
const MAX_BODY = 400_000;
const ITEM = /\b[A-Z]{3}-[A-Z2-9]{4}\b/g;
const IN_THE_WINDOW = "The desk asks you a question only the owner can answer, in its own window.";

const say = content => ({ content });
const call = (name, args = {}) => ({ toolCalls: [{ name, arguments: args }] });

/**
 * Decide the next reply to a chat request.
 *
 * :param body: An OpenAI-style chat/completions body.
 * :return: {content} or {toolCalls: [{name, arguments}]}.
 */
export function reply(body) {
  const messages = body.messages || [];
  const system = textOf(messages.find(message => message.role === "system")?.content);
  const last = messages.findLastIndex(message => message.role === "user");
  const after = messages.slice(last + 1);
  const turn = {
    system,
    request: textOf(messages[last]?.content).trim(),
    said: textOf(messages.slice(0, Math.max(0, last)).findLast(message => message.role === "assistant")?.content),
    tools: (body.tools || []).map(tool => tool.function.name),
    ran: after.findLast(message => message.tool_calls?.length)?.tool_calls[0].function.name || null,
    result: readResult(textOf(after.findLast(message => message.role === "tool")?.content)),
  };
  if (/You are the assistant on Lostline/.test(system)) return new CallerScript(turn).next();
  if (/lost-property desk of/.test(system)) return new DeskScript(turn).next();
  return say("This scripted demo only knows Lostline and its desks.");
}

function textOf(content) {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map(part => part.text || "").join("") : "";
}

/** A tool's result: a website action's value, or a partner's own words. */
function readResult(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed.cruse && typeof parsed.text === "string") return { text: parsed.text };
    if (parsed.status) return { status: parsed.status, value: parsed.result, text: parsed.error || parsed.message || "" };
  } catch {
    // Not JSON: a partner's plain answer or an error message.
  }
  return { text: raw };
}

const itemLine = match => `- **${match.label}** (${match.item_ref}), found ${match.found_day}, ${match.zone}`;

/** Lostline's own agent. */
class CallerScript {
  static HELP = "I am a scripted demo, not an AI model, so I only follow a few requests. Describe a lost item in one sentence, such as \"I lost my blue backpack yesterday on the metro\". Say \"check again\" to look for items that turned up later, or ask which desks are open. For free conversation, add your own key in AI model settings.";

  constructor(turn) {
    Object.assign(this, turn);
    this.words = this.request.toLowerCase();
    // The instructions give each desk's letters and tool, as a model would read them.
    const [, list = ""] = /starts with its desk's letters: (.+)\.$/m.exec(this.system) || [];
    this.desks = [...list.matchAll(/([A-Z]{3})- (\w+)/g)].map(([, prefix, tool]) => ({ prefix, tool }));
  }

  next() {
    if (this.ran === "website_search_desks") return this.matches("");
    if (this.ran === "website_check_again") return this.matches("again");
    if (this.ran === "website_get_lostline_state") return this.openingHours();
    if (this.ran) return this.deskAnswer();

    const [ref] = this.refsIn(this.request);
    if (ref) return this.claim(ref);
    if (/\b(inside|contents?|describe|details?|what('s| is| are) in)\b/.test(this.words)) {
      return say("I cannot tell you that, and no desk will: if the details were public, anyone could claim the bag. A desk tells me only the kind of item, its colour, and where and when it was found.");
    }
    if (/\b(hours|phone number|(which|what) desks|when (are|is|do|does) .*open)\b/.test(this.words)) return call("website_get_lostline_state");
    if (/\b(again|anything new|any news|turned up)\b/.test(this.words)) return call("website_check_again");
    const category = categoryFromWords(this.words);
    if (category) {
      return call("website_search_desks", { category, colours: coloursFromWords(this.words), owner_words: this.request.slice(0, 600) });
    }
    if (/\b(claim|mine|that one|that's it|yes)\b/.test(this.words)) return this.claimListed();
    if (/\b(none|neither|not|no)\b/.test(this.words)) {
      return say("Then none of these is yours. Items often turn up days later, so come back and press \"Check again\". This browser remembers your report.");
    }
    if (this.refsIn(this.said).length) {
      return say(`If that is what makes your item special, keep it for the desk: I do not pass it on. Press "Claim this" on the item's card, or type its reference. ${IN_THE_WINDOW}`);
    }
    if (/\b(lost|left|forgot|missing|bags?)\b/.test(this.words)) {
      return say(`Which of these comes closest: ${CATEGORIES.join(", ")}? Say it in one sentence, such as "I lost my blue backpack yesterday on the metro".`);
    }
    return say(CallerScript.HELP);
  }

  /** The item references in some text that belong to a desk Lostline knows. */
  refsIn(text) {
    const known = new Set(this.desks.map(desk => desk.prefix));
    return [...new Set(text.toUpperCase().match(ITEM) || [])].filter(ref => known.has(ref.slice(0, 3)));
  }

  claim(ref) {
    return call(this.desks.find(desk => desk.prefix === ref.slice(0, 3)).tool, { request: `CLAIM item=${ref}` });
  }

  /** "That's mine", with no reference: the item listed before, when it is clear which. */
  claimListed() {
    let refs = this.refsIn(this.said);
    // A word that only one desk's name has, such as "metro" or "stadium", picks that desk.
    const isOwn = word => this.desks.filter(desk => desk.tool.split("_").includes(word)).length === 1;
    const named = this.desks.filter(desk => desk.tool.split("_").some(word => isOwn(word) && this.words.includes(word)));
    if (named.length) refs = refs.filter(ref => named.some(desk => desk.prefix === ref.slice(0, 3)));
    if (refs.length === 1) return this.claim(refs[0]);
    return say(refs.length ? `Which one? Press "Claim this" on its card, or type its reference, such as ${refs[0]}.` : CallerScript.HELP);
  }

  matches(again) {
    const { value, text } = this.result;
    if (!value?.ok) return say(value?.reason || text || "That did not work. Please try again.");
    if (value.answers.every(({ status }) => status === "declined")) {
      return say(`${NOBODY_ASKED} If you change your mind, press "Check again".`);
    }
    const fresh = new Set(value.new_items || []);
    const lines = [];
    for (const { matches = [], desk } of value.answers) {
      for (const match of matches) {
        if (!again || fresh.has(match.item_ref)) lines.push(`${itemLine(match)}. ${desk}.`);
      }
    }
    const missing = value.answers.filter(entry => entry.status !== "answered")
      .map(entry => entry.status === "declined" ? `You declined ${entry.desk}, so nothing was sent there.` : `${entry.desk} could not answer.`);
    const parts = [];
    if (lines.length) {
      parts.push(again ? "New since you last looked:" : "These fit your description:", lines.join("\n"));
      parts.push(`Is one of them yours? Press "Claim this" on its card, or type its reference. ${IN_THE_WINDOW}`);
    } else if (again) {
      parts.push("Nothing new since you last looked. Items often turn up days later, so try again tomorrow.");
    } else {
      parts.push("No desk on your route has it yet. Items often turn up days later. This browser remembers your report, without your name or number, so come back and press \"Check again\".");
    }
    if (value.asked_before) parts.push("The desks answered this a moment ago, so I sent them nothing new. Say \"check again\" to ask them once more.");
    return say([...parts, ...missing].join("\n\n"));
  }

  openingHours() {
    const desks = this.result.value?.desks || [];
    return say(["I can ask these desks for you, each only after you agree:", ...desks.map(desk => `- **${desk.desk}**: ${desk.hours}. Phone ${desk.phone}.`)].join("\n"));
  }

  deskAnswer() {
    const { text } = this.result;
    if (/user declined/.test(text)) return say("You declined, so I did not contact that desk and nothing was sent.");
    return say(text || "The desk did not answer. Please try again, or open the desk's own page.");
  }
}

/** A desk's agent, on the desk's own page or asked by Lostline. */
class DeskScript {
  static HELP = "I am a scripted demo, not an AI model. Tell me what you lost, its colour and when, such as \"a black umbrella, two days ago\", or ask for our opening hours.";
  static ABROAD = /\b(abroad|another country|overseas|post|ship|mail)\b/;

  constructor(turn) {
    Object.assign(this, turn);
    this.words = this.request.toLowerCase();
  }

  next() {
    if (this.ran === "website_search_found") return this.found();
    if (this.ran === "website_claim_item") return this.claimed();
    if (this.ran === "website_get_desk_info") return this.info();

    const fields = Object.fromEntries([...this.request.matchAll(/(\w+)=([^=]*?)(?=\s+\w+=|$)/g)].map(([, key, value]) => [key, value.trim()]));
    if (/^SEARCH\b/.test(this.request)) {
      return call("website_search_found", {
        category: fields.category,
        lost_from: fields.from,
        lost_to: fields.to,
        ...(fields.colours && { colours: fields.colours.split(",") }),
        ...(fields.zones && { zones: fields.zones.split(",") }),
      });
    }
    const [ref] = this.request.toUpperCase().match(ITEM) || [];
    if (ref) return call("website_claim_item", { item_ref: ref });
    if (DeskScript.ABROAD.test(this.words) || /\b(open|hours|where|phone number|courier)\b/.test(this.words)) return call("website_get_desk_info");
    const category = categoryFromWords(this.words);
    if (!category) return say(DeskScript.HELP);
    const { lost_from, lost_to } = daysFromWords(this.words);
    return call("website_search_found", { category, colours: coloursFromWords(this.words), lost_from, lost_to });
  }

  found() {
    const { value, text } = this.result;
    if (!value?.ok) return say(value?.reason || text || "The search did not work.");
    if (!value.matches.length) return say("Nothing here fits yet. Items can arrive days after they are lost.");
    return say(["These fit:", ...value.matches.map(itemLine), "To claim one, give its reference."].join("\n"));
  }

  claimed() {
    const { value, status, text } = this.result;
    if (status === "cancelled") return say("Cancelled. Nothing was booked.");
    if (status === "unknown") return say(`I do not know whether the return was booked (${text}). Please call the desk before you try again.`);
    if (value?.request_id) return say(`Your return is booked. Request number **${value.request_id}**. Pickup: ${value.pickup}. ${value.bring}`);
    if (value?.status === "form_open") return say("The claim form is open on this page. Answer the question there, then pick a pickup time. Nothing is booked until you do.");
    return say(value?.reason || text || "Nothing was booked.");
  }

  info() {
    const desk = this.result.value || {};
    if (DeskScript.ABROAD.test(this.words)) return say(`No, not abroad. ${desk.courier?.replace(/\.$/, "")}. Someone else can also collect it for you: call ${desk.phone}.`);
    return say(`We are open ${desk.hours}. You find us at ${desk.location}. Phone ${desk.phone}. Bring photo ID.`);
  }
}

/** Turn a reply into an OpenAI-style server-sent-events body. */
export function toSse(answer, model = DEMO_MODEL) {
  const chunk = (delta, finish_reason = null) => ({ id: "chatcmpl-demo", object: "chat.completion.chunk", created: 0, model, choices: [{ index: 0, delta, finish_reason }] });
  const chunks = answer.toolCalls
    ? [
      chunk({ role: "assistant", tool_calls: answer.toolCalls.map((tool, index) => ({ index, id: `call_${crypto.randomUUID().slice(0, 8)}`, type: "function", function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) }),
      chunk({}, "tool_calls"),
    ]
    : [chunk({ role: "assistant", content: answer.content }), chunk({}, "stop")];
  return `${chunks.map(entry => `data: ${JSON.stringify(entry)}\n\n`).join("")}data: [DONE]\n\n`;
}

/** Answer GET <base>/models. */
export function listModels() {
  return Response.json({ object: "list", data: [{ id: DEMO_MODEL, object: "model", owned_by: "lostline" }] });
}

/** Answer POST <base>/chat/completions. */
export async function answerChat(request) {
  const refuse = (status, message) => Response.json({ error: { message, code: status } }, { status });
  if (request.headers.get("sec-fetch-site") === "cross-site") return refuse(403, "This demo model only answers this site's own pages.");
  const text = await request.text();
  if (text.length > MAX_BODY) return refuse(413, "This conversation is too long for the demo model. Start a new chat.");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse(400, "The body is not valid JSON.");
  }
  if (!Array.isArray(body?.messages)) return refuse(400, "Send messages as a list.");
  return new Response(toSse(reply(body), body.model), { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" } });
}
