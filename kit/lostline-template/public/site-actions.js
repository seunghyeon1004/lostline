// Registers Lostline's own actions for its assistant. The page decides which desks are on
// the route and what each one is sent; the model only starts it.
import { CATEGORIES, COLOURS } from "./js/catalog.js";
import { LostlinePage } from "./js/lostline-page.js";

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };
// Time for the visitor to read several consent cards.
const ASKING_MS = 280_000;

export function registerActions(actions) {
  actions.register({
    name: "get_lostline_state",
    description: "Read today's date, the lost-property desks Lostline can ask (places, hours, phone, page link) and the saved report. Changes nothing.",
    effect: "read",
    inputSchema: NO_INPUT,
    execute: () => LostlinePage.page.getState(),
  });
  actions.register({
    name: "search_desks",
    description: "The one step for a new lost-item description: saves the report, works out the route from the visitor's own words, and asks every lost-property desk on it, each after a consent card. Returns each desk's matches. If these desks have just answered the same report, it returns their answers with asked_before true and sends nothing: to ask them anew, use check_again. Takes no personal details.",
    effect: "read",
    timeoutMs: ASKING_MS,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["category", "owner_words"],
      properties: {
        category: { type: "string", enum: CATEGORIES, description: "The closest category to what was lost." },
        colours: { type: "array", maxItems: 3, items: { type: "string", enum: COLOURS }, description: "Main colours the visitor named." },
        when: { type: "string", maxLength: 60, description: "When it was lost, such as yesterday, 2 days ago, or a date." },
        owner_words: { type: "string", maxLength: 600, description: "The visitor's own description, copied unchanged. The page reads the route from it. It is not sent to any desk." },
      },
    },
    execute: args => LostlinePage.page.search(args),
  });
  actions.register({
    name: "check_again",
    description: "Ask the desks again for the saved report, to see if the item has turned up since. Each desk gets a new consent card. Returns each desk's matches, and in new_items the references that were not there the last time.",
    effect: "read",
    timeoutMs: ASKING_MS,
    inputSchema: NO_INPUT,
    execute: () => LostlinePage.page.checkAgain(),
  });
}
