// The actions this desk shares with other agent sites, through its action bridge. The
// bridge runs on this desk's origin, so every action calls this desk's own server.
//   get_desk_info, search_found: public facts and coarse matches, for any agent site.
//   claim_item: opens this desk's own window, only for the callers this desk trusts.
import { DeskActions } from "../js/desk-actions.js";
import { ClaimWindow } from "./claim-window.js";

export function registerActions(actions) {
  for (const read of [DeskActions.info(), DeskActions.search()]) {
    actions.register({ ...read, availability: "bridge", callerOrigins: ["*"] });
  }
  actions.register(ClaimWindow.definition());
}
