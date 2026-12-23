// "What left your browser": a plain-language view of the runtime's own trace. It reads what
// really happened, not an agent's words: which desks were contacted after which consent,
// what each was sent, and where the model calls went.
import { el } from "./dom.js";
import { DESKS } from "./lostline-config.js";

const ACTIONS = {
  get_desk_info: "The desk's own site gave its public facts.",
  search_found: "The desk's own server searched its records.",
  claim_item: "The desk opened its own window. What you type there goes only to that desk.",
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
    const at = new Date().toISOString();
    const time = el("time", at.slice(11, 19));
    time.dateTime = at;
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
      this.add("consent", peerOrigin, `You allowed this ${decision === "always" ? "until you reload the page" : "once"}: "${requestText}"`);
    }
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
    } else if (kind === "tool" && phase === "start" && DESKS.some(desk => desk.host === origin)) {
      const text = ACTIONS[event.tool?.replace("website_", "")];
      if (text) this.add("action", origin, text);
    }
  }
}
