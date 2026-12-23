// Asks every desk on the owner's route, in page code rather than by the model.
// The model calls one action; this code decides which desks are on the route, shows
// the runtime's own consent card for each one in turn, and runs each approved desk's
// published agent in this browser, on the visitor's model and key, exactly as a
// model-made partner call would. A desk off the route is never contacted.
import { LOSTLINE } from "./lostline-config.js";

// Words that put an operator on the route, read from the owner's own words.
const ROUTE_WORDS = {
  airport: /\b(airport|terminal|flight|plane|arrivals|departures|check-?in|baggage)\b/i,
  metro: /\b(metro|subway|underground|tube|train|trains|line\s*\d+|station|platform)\b/i,
  stadium: /\b(stadium|match|game|concert|stand|grandstand|arena)\b/i,
  cab: /\b(cab|taxi|blue\s*cab)\b/i,
};

/** Operators named in the owner's words or places, in desk order. */
export function routeFromWords(text) {
  return LOSTLINE.desks.map(d => d.key).filter(key => ROUTE_WORDS[key]?.test(text || ""));
}

// The time one approved desk's agent gets for its model calls.
const PER_DESK_LIMIT_MS = 90000;

function engineOrNull() {
  return (typeof window !== "undefined" && window.__nsweb?.engine) || null;
}

function answerText(result) {
  if (typeof result === "string") return result;
  return String(result?.text ?? result?.content ?? JSON.stringify(result ?? ""));
}

/**
 * Ask one desk, after the visitor agrees on its card.
 */
async function askDesk(engine, span, item, DeadlineClock) {
  const desk = LOSTLINE.desks.find(d => d.tool === item.tool);
  if (!desk) return null;
  const here = new URL(engine.top.base).host;
  const host = new URL(desk.networkUrl).host;
  const decision = await engine.requestConsent({
    kind: "network",
    peerLabel: desk.name,
    peerOrigin: host,
    requestText: item.request,
    est: { totalTokens: Math.round((item.request.length + 300) / 4) * 2, costText: engine.mockLLM ? "$0.00 (mock)" : null },
  });
  if (decision === "decline") {
    engine.trace.note("consent", { parent: span, origin: here, peerOrigin: host, decision: "declined" });
    return { desk: desk.name, tool: desk.tool, status: "declined", answer: "The visitor declined; this desk was not contacted." };
  }
  // This desk's own budget. Its clock starts now, not while other desks' cards were open.
  const composition = {
    deadline: Date.now() + PER_DESK_LIMIT_MS,
    remoteCalls: 1,
    maxRemoteCalls: 1,
    peerCalls: new Map([[desk.networkUrl, 1]]),
    maxCallsPerPeer: 1,
    agentCalls: 0,
    maxAgentCalls: 8,
  };
  composition.clock = new DeadlineClock(composition);
  try {
    const session = await engine.resolveRemote(desk.networkUrl, [], span, engine.top.manifest, engine.top.base);
    const request = { user_message: { type: "HUMAN", text: item.request }, sly_data: {}, chat_filter: { chat_filter_type: "MINIMAL" } };
    const { result } = await session.invoke(request, { parentSpan: span, chain: [], composition });
    return { desk: desk.name, tool: desk.tool, status: "answered", answer: answerText(result).slice(0, 2000) };
  } catch (error) {
    return { desk: desk.name, tool: desk.tool, status: "error", answer: `Could not reach this desk: ${String(error?.message || error).slice(0, 200)}` };
  } finally {
    composition.clock.end();
  }
}

/**
 * Ask each desk in desksToAsk ({tool, desk, request}). The cards come one at a time, and a
 * desk starts to answer as soon as its own card is approved, while the next card is open.
 * Returns one entry per desk, in the same order: its answer, or that the visitor
 * declined, or what went wrong.
 */
export async function askDesks(desksToAsk) {
  const engine = engineOrNull();
  if (!engine?.top) {
    return desksToAsk.map(d => ({ desk: d.desk, tool: d.tool, status: "not_asked", answer: "The assistant is not running, so no desk was asked." }));
  }
  const { DeadlineClock } = await import("../runtime/runner.js");
  const span = engine.trace.start("desk_fanout", { origin: new URL(engine.top.base).host, desks: desksToAsk.map(d => d.desk) });
  const out = (await Promise.all(desksToAsk.map(item => askDesk(engine, span, item, DeadlineClock)))).filter(Boolean);
  engine.trace.end(span, { resultPreview: out.map(o => `${o.desk}: ${o.status}`).join("; ") });
  return out;
}
