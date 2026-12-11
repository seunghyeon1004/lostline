// Boots Lostline's assistant and connects the trace panel and the desk statuses to the
// runtime's own consent card and trace. The page keeps working if the assistant fails.
import { TracePanel } from "./js/trace-panel.js";

export class AssistantMount {
  static GREETING = "Tell me what you lost, its colour, when, and how you travelled (airport, metro, stadium or cab). I will ask each desk on your route, one card at a time, after you agree.";

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    const panel = new TracePanel(document);
    AssistantMount.panel = panel;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      const engine = booted.engine;
      AssistantMount.engine = engine;
      AssistantMount.defaultConsent = engine.onConsent;
      engine.onConsent = AssistantMount.consent;
      booted.trace.addEventListener("event", event => panel.onTrace(event.detail));
      const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
      status.textContent = needsKey
        ? "The assistant needs your own AI provider key: open AI model settings below (Connect with OpenRouter or Otari, or paste a key). It stays in this browser."
        : "Assistant ready. Your key stays in this browser.";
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
    AssistantMount.panel.consentAsked(info);
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.panel.consentAnswered(info, decision);
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
    return decision;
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
