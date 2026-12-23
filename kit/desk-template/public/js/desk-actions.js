// The desk's actions, defined once. site-actions.js registers them for this desk's own
// assistant, and bridge/bridge-actions.js shares them with other agent sites, such as
// Lostline. Every action calls this desk's own server: its records never leave it.
import { CATEGORIES, COLOURS } from "./catalog.js";
import { DeskClient } from "./desk-client.js";
import { DESK } from "./desk-config.js";

export class DeskActions {
  static info() {
    return {
      name: "get_desk_info",
      description: "Read this desk's public facts: today's date, opening hours, location, phone, the places it covers, how long it keeps items, courier and what to bring. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => DeskClient.info(),
    };
  }

  static search() {
    return {
      name: "search_found",
      description: "Search the items this desk has found. Returns a few coarse matches, each with item_ref, label, found day and zone. It never returns what makes an item unique. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["category", "lost_from"],
        properties: {
          category: { type: "string", enum: CATEGORIES, description: "What was lost." },
          colours: { type: "array", maxItems: 3, items: { type: "string", enum: COLOURS }, description: "Main colours, if known." },
          lost_from: { type: "string", format: "date", description: "First day it may have been lost, YYYY-MM-DD." },
          lost_to: { type: "string", format: "date", description: "Last day it may have been lost, YYYY-MM-DD. Same as lost_from for one day." },
          zones: { type: "array", maxItems: 4, items: { type: "string", maxLength: 60 }, description: `Places where it may have been lost, such as ${DESK.zones.slice(0, 2).join(" or ")}.` },
        },
      },
      execute: args => DeskClient.read("search", args),
    };
  }

  /**
   * Claiming an item always happens in this desk's own form, where the owner answers the
   * item's question, picks a pickup time and types their contact details.
   *
   * :param how: The rest of the definition: description, effect and execute, and for the
   *   bridge its callers. The form opens in this page, or in a window for another site.
   */
  static claim(how) {
    return {
      name: "claim_item",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["item_ref"],
        properties: {
          item_ref: { type: "string", maxLength: 20, description: `The item's reference, such as ${DESK.prefix}-AB23.` },
        },
      },
      ...how,
    };
  }
}
