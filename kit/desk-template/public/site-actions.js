// Registers this desk's actions for its own assistant (agent-manifest.json loads it through
// "actions.module").
import { DeskActions } from "./js/desk-actions.js";
import { DeskPage } from "./js/desk-page.js";

export function registerActions(actions) {
  actions.register(DeskActions.info());
  actions.register(DeskActions.search());
  actions.register(DeskActions.claim({
    description: "Open this page's claim form for one item. The owner answers the item's question there, picks a pickup time and types their contact details, so never ask for any of these in the chat. It only opens the form: nothing is booked until the owner books it.",
    effect: "read",
    execute: ({ item_ref: itemRef }) => DeskPage.page.openClaim(itemRef),
  }));
}
