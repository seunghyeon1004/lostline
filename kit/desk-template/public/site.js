// Mounts the desk's assistant in the page. This desk has no irreversible action on its
// own page (returns are booked with the page's return form, or in the desk's window
// when another site asks), so the runtime's own dialogs are kept.
export class AssistantMount {
  static GREETING = "I can search what this desk found and check your answer to an item's question. Tell me what you lost, its colour and when.";

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { keepDotsOut } = await import("./js/plain-dots.js");
      keepDotsOut(document.querySelector("#agent-app") || document.body);
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      const engine = booted.engine;
      const { MessageClock } = await import("./js/message-clock.js");
      AssistantMount.clock = new MessageClock(engine);
      const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
      status.textContent = needsKey
        ? "The assistant needs your AI provider key. Add it in AI model settings below. The page works without it."
        : "Assistant connected to this page.";
      if (!needsKey) {
        const first = document.querySelector("#ns-msgs .ns-msg.bot");
        if (first) first.textContent = AssistantMount.GREETING;
      }
      return engine;
    } catch (error) {
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }
}

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
