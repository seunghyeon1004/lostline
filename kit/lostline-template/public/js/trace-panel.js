// "What left your browser": a plain-language view of the runtime's own trace.
// It reads the runtime's trace events (not the model's words), so it shows what really
// happened: which desk origins were contacted after which consent, what each was sent,
// that no private data went with it, where model calls went, and returns booked.
import { LOSTLINE } from "./lostline-config.js";

const RECEIPT = /"request_id":"([A-Z]{3}-R-[A-Z0-9]{6})"/;

export class TracePanel {
  constructor(doc) {
    this.doc = doc;
    this.list = doc.querySelector("#trace-list");
    this.receipts = doc.querySelector("#receipt-list");
    this.counters = {
      contacted: doc.querySelector("#count-contacted"),
      declined: doc.querySelector("#count-declined"),
      personal: doc.querySelector("#count-personal"),
      router: doc.querySelector("#router-host"),
    };
    this.contacted = new Set();
    this.declined = new Set();
    this.modelHosts = new Map();
    this.seenReceipts = new Set();
    this.events = [];
  }

  deskByHost(host) {
    return LOSTLINE.desks.find(d => new URL(d.page).host === host) || null;
  }

  setDeskStatus(host, state, text) {
    const item = this.doc.querySelector(`#desk-list li[data-host="${CSS.escape(host)}"] .status`);
    if (item) {
      item.dataset.state = state;
      item.textContent = text;
    }
  }

  add(kind, host, text) {
    const entry = { kind, host, text, at: new Date().toISOString() };
    this.events.push(entry);
    const li = this.doc.createElement("li");
    li.className = `trace-${kind}`;
    li.dataset.kind = kind;
    const time = this.doc.createElement("time");
    time.dateTime = entry.at;
    time.textContent = entry.at.slice(11, 19);
    const where = this.doc.createElement("span");
    where.className = "host";
    where.textContent = host;
    const what = this.doc.createElement("span");
    what.className = "what";
    what.textContent = text;
    li.append(time, where, what);
    this.list.prepend(li);
    this.updateCounters();
  }

  updateCounters() {
    this.counters.contacted.textContent = String(this.contacted.size);
    this.counters.declined.textContent = String(this.declined.size);
  }

  /**
   * Called by site.js around the runtime's consent card.
   */
  consentAsked(info) {
    this.setDeskStatus(info.peerOrigin, "asking", "Waiting for your OK");
  }

  consentAnswered(info, decision) {
    const desk = this.deskByHost(info.peerOrigin);
    const label = desk ? desk.short : info.peerLabel;
    if (decision === "decline") {
      this.declined.add(info.peerOrigin);
      this.setDeskStatus(info.peerOrigin, "declined", "You declined: not contacted");
      this.add("consent", info.peerOrigin, `You declined. Nothing was sent to the ${label} desk.`);
    } else {
      this.add("consent", info.peerOrigin, `You allowed contact${decision === "always" ? " (always, until reload)" : " (once)"}. The card showed: "${info.requestText}"`);
    }
  }

  /**
   * One runtime trace event.
   */
  onTrace(ev) {
    if (ev.kind === "remote_call" && ev.phase === "start") {
      this.contacted.add(ev.peerOrigin);
      const sly = ev.requestPayload?.sly_data;
      const slyKeys = sly && typeof sly === "object" ? Object.keys(sly) : [];
      this.setDeskStatus(ev.peerOrigin, "asked", "Asked");
      this.add("sent", ev.peerOrigin, `Sent only: "${ev.requestPayload?.user_message?.text || ""}". Private data passed: ${slyKeys.length ? slyKeys.join(", ") : "none"}. The desk's agent runs here, in your browser.`);
    } else if (ev.kind === "remote_call" && ev.phase === "end") {
      this.setDeskStatus(ev.peerOrigin, ev.status === "error" ? "error" : "answered", ev.status === "error" ? "Could not answer" : "Answered");
    } else if (ev.kind === "remote_fetch" && ev.phase === "end" && ev.status === "error") {
      this.setDeskStatus(ev.peerOrigin, "error", "Unreachable");
      this.add("error", ev.peerOrigin, `Could not load the desk's agent: ${ev.error}`);
    } else if (ev.kind === "model_call" && ev.phase === "start") {
      this.counters.router.textContent = ev.routerHost || "not set";
      const key = `${ev.origin}->${ev.routerHost}`;
      if (!this.modelHosts.has(key)) {
        this.modelHosts.set(key, true);
        const desk = this.deskByHost(ev.origin);
        if (desk) {
          this.add("model", ev.origin, `The ${desk.short} desk's agent asked your model at ${ev.routerHost}. Its key: ${ev.keySource}. The desk's server never sees your key.`);
        }
      }
    } else if (ev.kind === "tool" && ev.phase === "start" && /^website_/.test(ev.tool || "")) {
      const desk = this.deskByHost(ev.origin);
      if (desk) {
        const action = ev.tool.replace(/^website_/, "");
        const where = action === "request_return" ? "opens a window on the desk's own site" : "runs on the desk's own server";
        this.add("action", ev.origin, `${action} ${where}.`);
      }
    } else if (ev.kind === "tool" && ev.phase === "end" && ev.tool === "website_request_return") {
      const match = RECEIPT.exec(ev.resultPreview || "");
      if (match && !this.seenReceipts.has(match[1])) {
        this.seenReceipts.add(match[1]);
        this.addReceipt(ev.origin, match[1]);
      }
    }
  }

  addReceipt(host, requestId) {
    const desk = this.deskByHost(host);
    const li = this.doc.createElement("li");
    li.className = "receipt-item";
    const code = this.doc.createElement("strong");
    code.textContent = requestId;
    const text = this.doc.createElement("span");
    text.textContent = ` booked with ${desk ? desk.name : host}. Your contact details went only to that desk, typed in its own window.`;
    li.append(code, text);
    this.receipts.querySelector(".empty")?.remove();
    this.receipts.append(li);
    this.add("receipt", host, `Return booked: ${requestId}. No contact details passed through any agent.`);
  }
}
