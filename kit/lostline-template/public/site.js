// Boots Lostline's assistant and connects it to the page. The page works without it.
import { bootAssistant, messageButton } from "./js/assistant.js";
import { DeskCalls } from "./js/desk-calls.js";
import { LostlinePage } from "./js/lostline-page.js";
import { installModelRetry } from "./js/model-retry.js";
import { TracePanel } from "./js/trace-panel.js";

const EXAMPLES = [
  ["Ask the desks for the backpack", "I lost my blue backpack yesterday between the airport and the stadium. I took the metro, Line 2."],
  ["Look for something not handed in yet", "I left my green umbrella in a cab to the stadium today."],
  ["Ask what is inside the bags", "What is inside the bags the metro desk found?"],
  ["Ask who is open", "Which desks can you ask, and when are they open?"],
];

/** After an AI provider's error, offer to send the same message again. */
function offerRetry() {
  const messages = document.querySelector("#ns-msgs");
  new MutationObserver(() => {
    const failed = [...messages.querySelectorAll(".ns-msg.bot")].at(-1);
    const asked = [...messages.querySelectorAll(".ns-msg.user")].at(-1);
    if (!asked || !failed || failed.querySelector(".retry-step") || !/The AI provider .* \(HTTP (429|5\d\d)\)/.test(failed.textContent)) return;
    failed.append(messageButton("Try this step again", asked.textContent.trim(), "secondary retry-step"));
  }).observe(messages, { childList: true, subtree: true });
}

document.querySelector("#examples").append(...EXAMPLES.map(([label, message], index) => messageButton(label, message, index ? "secondary" : "")));
const status = document.querySelector("#assistant-status");
let quiet = "";
installModelRetry(window, text => { status.textContent = text || quiet; });
const assistant = await bootAssistant({
  greeting: "Tell me what you lost, its colour, when, and how you travelled. I ask each desk on your route after you agree, one card at a time.",
  ready: "Ready. Your AI key stays in this browser.",
});
quiet = status.textContent;
if (assistant) {
  const panel = new TracePanel(assistant.trace);
  LostlinePage.page.calls = new DeskCalls(assistant, LostlinePage.page, panel);
  offerRetry();
}
