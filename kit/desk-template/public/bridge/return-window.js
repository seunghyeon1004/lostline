// The return booking this desk shares with trusted agent sites, such as Lostline.
// A booking is irreversible, so the runtime runs it in a window on this desk's own
// origin. The owner checks the item, picks a pickup and types their own details here.
// The calling assistant gets back only the request id and the pickup.
import { DESK } from "../js/desk-config.js";
import { ReturnForm } from "../js/return-form.js";

export class ReturnWindow {
  static definition() {
    return {
      name: "request_return",
      description: "Book the return of a verified item, in one call. Needs the item_ref and the claim_token from verify_ownership. A window opens on this desk's own site, where the owner picks a pickup time and types their own contact details, so never ask for them. Returns only once the owner has booked or cancelled there: the request_id, the pickup and what to bring, or ok false with the reason. Call it only when the owner asks to book the return.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: DESK.trustedCallers,
      confirmsInWindow: true,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["item_ref", "claim_token"],
        properties: {
          item_ref: { type: "string", maxLength: 20, description: "Item reference from search_found." },
          claim_token: { type: "string", maxLength: 20, description: "claim_token from verify_ownership, exactly as given." },
        },
      },
      execute: ReturnWindow.open,
    };
  }

  static async open(args, context) {
    document.title = `Book a return with ${DESK.name}`;
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = new URL("../styles.css", import.meta.url).href;
    document.head.append(sheet);
    document.body.classList.add("return-window");
    const header = document.createElement("header");
    header.className = "site-header";
    const brand = document.createElement("span");
    brand.className = "brand";
    brand.textContent = DESK.name;
    const note = document.createElement("span");
    note.className = "header-note";
    note.textContent = "Return window, fictional demo";
    header.append(brand, note);
    const main = document.createElement("main");
    document.body.append(header, main);
    let callerHost = "another site";
    try {
      callerHost = new URL(context?.callerOrigin).host;
    } catch {}
    return ReturnForm.open(main, { itemRef: String(args.item_ref).trim().toUpperCase(), claimToken: args.claim_token, callerHost });
  }
}
