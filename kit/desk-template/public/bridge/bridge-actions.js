// The actions this desk shares with other agent sites, through its action bridge.
// The bridge runs on this desk's origin, so every action calls this desk's own server.
//   get_desk_info, search_found: public facts and coarse matches, for any agent site ("*").
//   verify_ownership: only for the callers listed in TRUSTED_CALLERS, rate-limited on the server.
//   request_return: opens this desk's own window, where the owner types their details.
import { DeskActions } from "../js/desk-actions.js";
import { DESK } from "../js/desk-config.js";
import { ReturnWindow } from "./return-window.js";

const PUBLIC_READS = new Set(["get_desk_info", "search_found"]);

export function registerActions(actions) {
  for (const definition of DeskActions.readsFor(name => ({
    availability: "bridge",
    callerOrigins: PUBLIC_READS.has(name) ? ["*"] : DESK.trustedCallers,
  }))) {
    actions.register(definition);
  }
  actions.register(ReturnWindow.definition());
}
