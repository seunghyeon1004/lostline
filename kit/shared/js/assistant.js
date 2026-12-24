// Boots the agent runtime in the page, in the same way on Lostline and on every desk, and
// lets the page's own buttons send a message in the chat.
import { el } from "./dom.js";
import { MessageClock } from "./message-clock.js";
import { keepDotsOut } from "./plain-dots.js";

const BASE = new URL("../", import.meta.url).href;
const PAID_MODEL = name => `Ready. An AI model answers here, ${name}, and this site pays for it. It reads what you type, so keep proof and contact details for the desk's own form.`;
const SCRIPT = "Ready. A script answers for now, not the AI model, which may still read what you type. The script follows simple requests like the examples. For free conversation, add your own AI key in AI model settings.";
const OWN_KEY = "Ready. Your AI key stays in this browser. Your AI provider reads what you type here.";
const NEEDS_KEY = "This model needs your AI provider's key. Add it in AI model settings below. The rest of the page works without it.";
const FAILED = "The assistant could not load. The rest of this page works without it.";

// With a visitor's own key, the runtime asks the provider for its models before each
// message, so the agents start a moment after a button is pressed. The buttons rest from
// the press on, or a second press would send the message twice. If the agents have not
// started after this long, the message was not sent.
const START_MS = 5000;
// How long to wait for the site to say who answers. The first reply says it too.
const LOOKUP_MS = 4000;
let starting = 0;

/**
 * Boot the runtime in #agent-app and say in #assistant-status how it went.
 *
 * :param greeting: The chat's first message.
 * :param protect: protect({engine, trace}) puts the page's own limits around the runtime. It
 *   runs before the visitor can send anything. If it fails, the chat goes away.
 * :return: Whether the assistant runs.
 */
export async function bootAssistant(greeting, protect = () => {}) {
  const status = document.querySelector("#assistant-status");
  const app = document.querySelector("#agent-app");
  try {
    keepDotsOut(app);
    const { boot } = await import("../runtime/index.js");
    const { engine, trace } = await boot("#agent-app", { originUrl: BASE, sandboxWorkerUrl: `${BASE}runtime/sandbox-worker.js` });
    protect({ engine, trace });
    new MessageClock(engine);
    const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
    if (!needsKey) document.querySelector("#ns-msgs .ns-msg.bot").textContent = greeting;
    if (engine.publisherFundedLLM) await sayWhoAnswers(status, trace);
    else status.textContent = needsKey ? NEEDS_KEY : OWN_KEY;
    new MutationObserver(() => setStarting(false)).observe(document.querySelector(".ns-inputbar"), { attributeFilter: ["data-turn-active"] });
    refreshButtons();
    return true;
  } catch (error) {
    app.replaceChildren();
    status.textContent = FAILED;
    console.error("Assistant startup failed", error);
    return false;
  }
}

/**
 * Say whether the AI model that this site pays for answers, or the script. The site tells it
 * before the first message. The script can take over at any time, so later the runtime's
 * trace tells it with every reply.
 */
async function sayWhoAnswers(status, trace) {
  const inUse = document.querySelector("#ns-in-use");
  const settings = inUse.textContent;
  const say = scripted => {
    status.textContent = scripted ? SCRIPT : PAID_MODEL(status.dataset.model);
    inUse.textContent = scripted ? "In use: a script, no AI model" : settings;
  };
  trace.addEventListener("event", ({ detail }) => {
    if (detail.kind !== "model_call" || detail.phase !== "end" || detail.status !== "ok") return;
    say(detail.mock);
    // To the runtime a reply by the script is a routing error. Here it is the plan B, and the
    // status line says so. The style sheet hides the badge for a script.
    if (detail.mock) document.querySelector(".ns-llmbadge").className = "ns-llmbadge mock";
  });
  const scripted = await fetch(`${BASE}api/ai/v1/models`, { signal: AbortSignal.timeout(LOOKUP_MS) })
    .then(async reply => (await reply.json()).data[0].scripted)
    .catch(() => true);
  say(scripted);
}

/** Whether the chat can take a new message: it has loaded and no agent is working. */
function chatIsFree() {
  return !starting && document.querySelector(".ns-inputbar")?.dataset.turnActive === "false";
}

function setStarting(on) {
  clearTimeout(starting);
  starting = on ? setTimeout(setStarting, START_MS, false) : 0;
  refreshButtons();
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
 * :param message: The message, or a function that writes it when the button is pressed. An
 *   empty message is not sent.
 */
export function messageButton(label, message, className = "secondary") {
  const button = el("button", label, className);
  button.type = "button";
  button.dataset.sends = "chat";
  button.setAttribute("aria-disabled", String(!chatIsFree()));
  button.addEventListener("click", () => {
    if (!chatIsFree()) return;
    const text = typeof message === "function" ? message() : message;
    if (!text) return;
    document.querySelector("#ns-input").value = text;
    setStarting(true);
    document.querySelector("#ns-send").click();
    document.querySelector("#assistant").scrollIntoView({ block: "nearest" });
  });
  return button;
}
