// Boots the agent runtime in the page, in the same way on Lostline and on every desk, and
// lets the page's own buttons send a message in the chat.
import { el } from "./dom.js";
import { MessageClock } from "./message-clock.js";
import { keepDotsOut } from "./plain-dots.js";

const BASE = new URL("../", import.meta.url).href;
const DEMO = "Ready. This is a scripted demo, not an AI model, so it follows simple requests like the examples. For free conversation, add your own AI key in AI model settings.";
const NEEDS_KEY = "This model needs your AI provider's key. Add it in AI model settings below. The rest of the page works without it.";
const FAILED = "The assistant could not load. The rest of this page works without it.";

/**
 * Boot the runtime in #agent-app and say in #assistant-status how it went.
 *
 * :param texts: {greeting, ready}: the chat's first message, and the status line when the
 *   visitor's own model is connected.
 * :return: {engine, trace}, or null when the runtime could not load.
 */
export async function bootAssistant({ greeting, ready }) {
  const status = document.querySelector("#assistant-status");
  try {
    keepDotsOut(document.querySelector("#agent-app"));
    const { boot } = await import("../runtime/index.js");
    const { engine, trace } = await boot("#agent-app", { originUrl: BASE, sandboxWorkerUrl: `${BASE}runtime/sandbox-worker.js` });
    new MessageClock(engine);
    const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
    if (!needsKey) document.querySelector("#ns-msgs .ns-msg.bot").textContent = greeting;
    status.textContent = needsKey ? NEEDS_KEY : engine.mockLLM ? DEMO : ready;
    new MutationObserver(refreshButtons).observe(document.querySelector(".ns-inputbar"), { attributeFilter: ["data-turn-active"] });
    refreshButtons();
    return { engine, trace };
  } catch (error) {
    status.textContent = FAILED;
    console.error("Assistant startup failed", error);
    return null;
  }
}

/** Whether the chat can take a new message: it has loaded and no turn is running. */
function chatIsFree() {
  return document.querySelector(".ns-inputbar")?.dataset.turnActive === "false";
}

function refreshButtons() {
  for (const button of document.querySelectorAll("button[data-sends]")) {
    button.setAttribute("aria-disabled", String(!chatIsFree()));
  }
}

/**
 * Make a button that sends a message in the chat, as if the visitor had typed it. It rests
 * while the agents work, because a message sent then would change the running request.
 *
 * :param message: The message, or a function that writes it when the button is pressed.
 */
export function messageButton(label, message, className = "secondary") {
  const button = el("button", label, className);
  button.type = "button";
  button.dataset.sends = "chat";
  button.setAttribute("aria-disabled", String(!chatIsFree()));
  button.addEventListener("click", () => {
    if (!chatIsFree()) return;
    document.querySelector("#ns-input").value = typeof message === "function" ? message() : message;
    document.querySelector("#ns-send").click();
    document.querySelector("#agent-app").scrollIntoView({ block: "nearest" });
  });
  return button;
}
