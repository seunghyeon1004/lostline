// Registers this desk's actions for its own assistant (agent-manifest.json loads it
// through "actions.module"). The same definitions are shared with other agent sites
// through bridge/bridge-actions.js.
//
//   get_desk_info     read  public facts and today's date
//   search_found      read  coarse matches from the desk's server
//   verify_ownership  read  checks an owner's answer on the desk's server (3 tries)
//   request_return    irreversible, bridge only: opens this desk's own return window
//                     for another site's visitor. On this page, owners book a return
//                     with the page's own return form instead.
import { DeskActions } from "./js/desk-actions.js";

export const PAGE_ACTIONS = ["get_desk_info", "search_found", "verify_ownership"];
export const BRIDGE_ONLY_ACTIONS = ["request_return"];

export function registerActions(actions) {
  for (const definition of DeskActions.readsFor(null)) {
    if (PAGE_ACTIONS.includes(definition.name)) {
      actions.register(definition);
    }
  }
}
