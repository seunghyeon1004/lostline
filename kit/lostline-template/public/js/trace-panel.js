// "What left your browser": a plain-language view of the runtime's own trace. It reads what
// really happened, not an agent's words: which desks were contacted after which consent,
// what each was sent, and where the model calls went.
import { el } from "./dom.js";
import { DESKS } from "./lostline-config.js";

const ACTIONS = {
  get_desk_info: () => "The desk's own site gave its public facts. It was sent nothing.",
  search_found: search => `The desk's own server was asked for exactly this: ${Object.entries(search).map(([field, value]) => `${field.replace("_", " ")} ${[value].flat().join(", ")}`).join("; ")}.`,
  claim_item: ({ item_ref: item }) => `The desk opens its own window for ${item}. What you type there goes only to that desk.`,
};

export class TracePanel {
  constructor(trace) {
    this.list = document.querySelector("#trace-list");
    this.contacted = new Set();
    this.declined = new Set();
    this.modelRoutes = new Set();
    trace.addEventListener("event", ({ detail }) => this.onTrace(detail));
  }

  add(kind, host, text) {
    const now = new Date();
    const time = el("time", now.toLocaleTimeString("en-GB"));
    time.dateTime = now.toISOString();
    const row = el("li");
    row.dataset.kind = kind;
    row.append(time, el("span", host, "host"), el("span", text));
    this.list.prepend(row);
    document.querySelector("#count-contacted").textContent = this.contacted.size;
    document.querySelector("#count-declined").textContent = this.declined.size;
  }

  consentAnswered({ peerOrigin, requestText }, decision) {
    if (decision === "decline") {
      this.declined.add(peerOrigin);
      this.add("consent", peerOrigin, "You declined. Nothing was sent.");
    } else {
      this.add("consent", peerOrigin, `${decision === "always" ? "You always allow this desk, until you load the page again" : "You allowed this once"}: "${requestText}"`);
    }
  }

  /** A desk's action is about to run on that desk's own site, with these arguments. */
  actionSent(host, name, args) {
    this.add("action", host, ACTIONS[name](args));
  }

  onTrace(event) {
    const { kind, phase, origin, peerOrigin } = event;
    if (kind === "remote_call" && phase === "start") {
      this.contacted.add(peerOrigin);
      const extra = Object.keys(event.requestPayload?.sly_data || {});
      this.add("sent", peerOrigin, `Sent only: "${event.requestPayload?.user_message?.text}". Private data with it: ${extra.join(", ") || "none"}.`);
    } else if (kind === "model_call" && phase === "start") {
      document.querySelector("#router-host").textContent = event.routerHost;
      const route = `${origin} ${event.routerHost}`;
      if (this.modelRoutes.has(route)) return;
      this.modelRoutes.add(route);
      if (DESKS.some(desk => desk.host === origin)) {
        this.add("model", origin, `The desk's agent runs in your browser and asks ${event.routerHost}. The desk's server never sees your AI key.`);
      }
    }
  }
}
