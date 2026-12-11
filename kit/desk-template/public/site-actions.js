// Registers this desk's actions for its own assistant (agent-manifest.json loads it
// through "actions.module"). The same actions are shared with other agent sites through
// bridge/bridge-actions.js. Booking a return (request_return) is shared only through
// the bridge: on this page, the owner books it with the page's own return form.
import { DeskActions } from "./js/desk-actions.js";

export function registerActions(actions) {
  for (const definition of DeskActions.readsFor(null)) {
    actions.register(definition);
  }
}
