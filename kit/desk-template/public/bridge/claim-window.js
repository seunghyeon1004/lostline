// The claim window this desk opens for trusted agent sites, such as Lostline. A return
// cannot be undone from outside, so the runtime runs this action in a window on this desk's
// own origin, and the owner does everything there.
import { ClaimForm } from "../js/claim-form.js";
import { DeskActions } from "../js/desk-actions.js";
import { DESK } from "../js/desk-config.js";
import { el } from "../js/dom.js";

// The calling site stops waiting 180 seconds after the window connects.
const LIMIT_MS = 170_000;

export class ClaimWindow {
  static definition() {
    return DeskActions.claim({
      description: "Hand an item back to its owner, in one call. Call it only when the owner says that this item is theirs. A window opens on this desk's own site, where the owner answers the item's question, picks a pickup time and types their contact details, so never ask for any of these. Returns when they have finished there: request_id, pickup and what to bring, or ok false with the reason.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: DESK.trustedCallers,
      confirmsInWindow: true,
      execute: ClaimWindow.open,
    });
  }

  static open({ item_ref: itemRef }, { callerOrigin }) {
    document.title = `Claim an item, ${DESK.name}`;
    document.documentElement.lang = "en";
    document.body.dataset.icon = DESK.icon;
    // The runtime's bridge page is made for a hidden frame, so it does not fit a phone's screen.
    const viewport = Object.assign(el("meta"), { name: "viewport", content: "width=device-width, initial-scale=1" });
    const styles = Object.assign(el("link"), { rel: "stylesheet", href: new URL("../styles.css", import.meta.url).href });
    document.head.append(viewport, styles);
    const header = el("header", "", "site-header");
    header.append(el("span", DESK.name, "brand"), el("span", "Fictional demo", "header-note"));
    const main = el("main", "", "claim-window");
    document.body.append(header, main);
    return ClaimForm.open(main, { itemRef: itemRef.trim().toUpperCase(), callerHost: new URL(callerOrigin).host, limitMs: LIMIT_MS });
  }
}
