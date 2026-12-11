// The desk's actions, defined once. site-actions.js registers them for this desk's own
// assistant; bridge/bridge-actions.js shares them with other agent sites, such as
// Lostline. Every action calls this desk's own server: the inventory and the answers
// never leave it.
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
      description: "Search the items this desk has found. Returns at most 3 coarse matches, each with item_ref, label, found day, zone and the question the owner must answer. It never returns what makes an item unique. Changes nothing.",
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
      execute: args => DeskClient.call("search", args),
    };
  }

  static verify() {
    return {
      name: "verify_ownership",
      description: "Check the owner's answer to an item's question, on this desk's server. Returns verified with a claim_token and pickup options, not_verified with attempts left, or locked after 3 wrong answers. Never reveals the right answer. Call it once per answer the owner gives; never guess answers yourself.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["item_ref", "answer"],
        properties: {
          item_ref: { type: "string", maxLength: 20, description: `Item reference from search_found, such as ${DESK.prefix}-AB12.` },
          answer: { type: "string", maxLength: 200, description: "The owner's own words, unchanged." },
        },
      },
      execute: args => DeskClient.call("verify", args),
    };
  }

  static readsFor(availability) {
    return [DeskActions.info(), DeskActions.search(), DeskActions.verify()].map(def => availability ? { ...def, ...availability(def.name) } : def);
  }
}
