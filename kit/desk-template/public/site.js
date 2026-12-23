// Mounts the desk's assistant in the page.
import { bootAssistant, messageButton } from "./js/assistant.js";
import { DESK } from "./js/desk-config.js";

const EXAMPLES = [
  `I lost a blue backpack yesterday on ${DESK.zones[0]}`,
  "When are you open?",
  "Can you post my item abroad?",
];

document.querySelector("#examples").append(...EXAMPLES.map(text => messageButton(text, text)));
await bootAssistant({
  greeting: "I can search what this desk found and open the claim form for an item. Tell me what you lost, its colour and when.",
  ready: "Ready. Your AI key stays in this browser.",
});
