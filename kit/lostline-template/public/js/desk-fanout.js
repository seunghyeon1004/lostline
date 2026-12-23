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

const PER_DESK_LIMIT_MS = 120000;

function engineOrNull() {
  return (typeof window !== "undefined" && window.__nsweb?.engine) || null;
}

function answerText(result) {
  if (typeof result === "string") return result;
  return String(result?.text ?? result?.content ?? JSON.stringify(result ?? ""));
}

/**
 * Ask each desk in desksToAsk ({tool, desk, request}) one after another. Returns one
 * entry per desk: its answer, or that the visitor declined, or what went wrong.
 */
export async function askDesks(desksToAsk) {
  const engine = engineOrNull();
  if (!engine?.top) {
    return desksToAsk.map(d => ({ desk: d.desk, tool: d.tool, status: "not_asked", answer: "The assistant is not running, so no desk was asked." }));
  }
  const composition = {
    deadline: Date.now() + 240000,
    remoteCalls: 0,
    maxRemoteCalls: LOSTLINE.desks.length,
    peerCalls: new Map(),
    maxCallsPerPeer: 1,
    agentCalls: 0,
    maxAgentCalls: 24,
  };
  const span = engine.trace.start("desk_fanout", { origin: new URL(engine.top.base).host, desks: desksToAsk.map(d => d.desk) });
  const out = [];
  for (const item of desksToAsk) {
    const desk = LOSTLINE.desks.find(d => d.tool === item.tool);
    if (!desk) continue;
    const host = new URL(desk.networkUrl).host;
    const decision = await engine.requestConsent({
      kind: "network",
      peerLabel: desk.name,
      peerOrigin: host,
      requestText: item.request,
      est: { totalTokens: Math.round((item.request.length + 300) / 4) * 2, costText: null },
    }, composition);
    if (decision === "decline") {
      engine.trace.note("consent", { parent: span, origin: new URL(engine.top.base).host, peerOrigin: host, decision: "declined" });
      out.push({ desk: desk.name, tool: desk.tool, status: "declined", answer: "The visitor declined; this desk was not contacted." });
      continue;
    }
    try {
      const session = await engine.resolveRemote(desk.networkUrl, [], span, engine.top.manifest, engine.top.base);
      composition.remoteCalls += 1;
      composition.peerCalls.set(desk.networkUrl, 1);
      const request = { user_message: { type: "HUMAN", text: item.request }, sly_data: {}, chat_filter: { chat_filter_type: "MINIMAL" } };
      let timer;
      const { result } = await Promise.race([
        session.invoke(request, { parentSpan: span, chain: [], composition }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("the desk took too long")), PER_DESK_LIMIT_MS); }),
      ]).finally(() => clearTimeout(timer));
      out.push({ desk: desk.name, tool: desk.tool, status: "answered", answer: answerText(result).slice(0, 2000) });
    } catch (error) {
      out.push({ desk: desk.name, tool: desk.tool, status: "error", answer: `Could not reach this desk: ${String(error?.message || error).slice(0, 200)}` });
    }
  }
  engine.trace.end(span, { resultPreview: out.map(o => `${o.desk}: ${o.status}`).join("; ") });
  return out;
}
