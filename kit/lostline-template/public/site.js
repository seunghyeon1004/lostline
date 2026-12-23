// Boots Lostline's assistant and connects the trace panel and the desk statuses to the
// runtime's own consent card and trace. The page keeps working if the assistant fails.
import { TracePanel } from "./js/trace-panel.js";
import { installModelRetry } from "./js/model-retry.js";

// A desk call the visitor approved whose answer never came back (the model provider
// failed mid-way) is not asked about again for this long, if the same step is retried.
const RESUME_MS = 15 * 60 * 1000;

export class AssistantMount {
  static GREETING = "Tell me what you lost, its colour, when, and how you travelled (airport, metro, stadium or cab). I will ask each desk on your route, one card at a time, after you agree.";

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    const panel = new TracePanel(document);
    AssistantMount.panel = panel;
    AssistantMount.unfinished = new Map();
    let readyText = "";
    installModelRetry(window, text => {
      if (text) status.textContent = text;
      else if (readyText) status.textContent = readyText;
    });
    try {
      const { keepDotsOut } = await import("./js/plain-dots.js");
      keepDotsOut(document.querySelector("#agent-app") || document.body);
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      const engine = booted.engine;
      AssistantMount.engine = engine;
      const { MessageClock } = await import("./js/message-clock.js");
      AssistantMount.clock = new MessageClock(engine);
      AssistantMount.defaultConsent = engine.onConsent;
      engine.onConsent = AssistantMount.consent;
      booted.trace.addEventListener("event", event => {
        panel.onTrace(event.detail);
        AssistantMount.trackDeskCall(event.detail);
      });
      AssistantMount.watchForProviderErrors();
      const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
      status.textContent = needsKey
        ? "The assistant needs your own AI provider key: open AI model settings below (Connect with OpenRouter or Otari, or paste a key). It stays in this browser."
        : "Assistant ready. Your key stays in this browser.";
      readyText = status.textContent;
      if (!needsKey) {
        const first = document.querySelector("#ns-msgs .ns-msg.bot");
        if (first) first.textContent = AssistantMount.GREETING;
      }
      return engine;
    } catch (error) {
      status.textContent = "The assistant could not load. You can still fill in the report and open each desk's page yourself.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * The runtime's consent card, unchanged, with the panel told before and after.
   */
  static async consent(info) {
    const key = `${info.peerOrigin}|${info.requestText}`;
    const approvedAt = AssistantMount.unfinished.get(key);
    if (approvedAt && Date.now() - approvedAt < RESUME_MS) {
      AssistantMount.panel.add("consent", info.peerOrigin, `Same step retried; you allowed it before. The card showed: "${info.requestText}"`);
      return "allow";
    }
    AssistantMount.panel.consentAsked(info);
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.panel.consentAnswered(info, decision);
    if (decision !== "decline") AssistantMount.unfinished.set(key, Date.now());
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
    return decision;
  }

  /** A desk call that came back with an answer is finished: a new one asks again. */
  static trackDeskCall(ev) {
    if (ev.kind !== "remote_call" || ev.phase !== "end" || ev.status !== "ok") return;
    const text = ev.requestPayload?.user_message?.text;
    if (text) AssistantMount.unfinished.delete(`${ev.peerOrigin}|${text}`);
  }

  /**
   * When the provider still refuses after the retries, offer to send the same
   * message again. The step resumes where it was: a desk already approved for it
   * is not asked about again.
   */
  static watchForProviderErrors() {
    const msgs = document.querySelector("#ns-msgs");
    if (!msgs) return;
    let lastUser = "";
    new MutationObserver(() => {
      const users = msgs.querySelectorAll(".ns-msg.user");
      if (users.length) lastUser = users[users.length - 1].textContent.trim();
      const bots = msgs.querySelectorAll(".ns-msg.bot");
      const last = bots[bots.length - 1];
      if (!last || last.dataset.retryOffered || !/The AI provider .* \(HTTP (429|5\d\d)\)/.test(last.textContent)) return;
      last.dataset.retryOffered = "1";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "retry-step";
      button.textContent = "Try this step again";
      button.addEventListener("click", () => {
        const input = document.querySelector("#ns-input");
        if (!input || !lastUser) return;
        input.value = lastUser;
        document.querySelector("#ns-send")?.click();
        button.remove();
      });
      last.append(button);
    }).observe(msgs, { childList: true, subtree: true });
  }

  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) return;
    title.tabIndex = -1;
    title.focus();
  }
}

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
