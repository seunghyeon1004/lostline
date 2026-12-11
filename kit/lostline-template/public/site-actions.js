// Registers Lostline's own actions for its assistant. Both wrap the page object, so the
// assistant and the page's form follow the same rules.
import { CATEGORIES, COLOURS } from "./js/catalog.js";
import { LOSTLINE } from "./js/lostline-config.js";
import { LostlinePage } from "./js/lostline-page.js";

export function registerActions(actions) {
  actions.register({
    name: "get_lostline_state",
    description: "Read today's date (and yesterday's), the lost-property desks Lostline can ask with their places, hours, phone and page link, the categories, and the saved report. Changes nothing. Call it before saving a report, to work out dates.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => LostlinePage.page.getState(),
  });
  actions.register({
    name: "save_report",
    description: "Save the lost-item report on the page and get desks_to_ask: each desk's tool and the exact request to send it. Takes no personal details. Call it when the visitor describes what they lost, after reading today's date.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["category", "lost_from"],
      properties: {
        category: { type: "string", enum: CATEGORIES, description: "The closest category to what was lost." },
        colours: { type: "array", maxItems: 3, items: { type: "string", enum: COLOURS }, description: "Main colours the visitor named." },
        lost_from: { type: "string", format: "date", description: "First day it may have been lost, YYYY-MM-DD, worked out from today." },
        lost_to: { type: "string", format: "date", description: "Last day it may have been lost, YYYY-MM-DD. Same as lost_from for one day." },
        route: {
          type: "array",
          maxItems: LOSTLINE.desks.length,
          items: { type: "string", enum: LOSTLINE.desks.map(d => d.key), "x-ui": { enumLabels: LOSTLINE.desks.map(d => d.operator) } },
          description: "Operators the visitor used or passed through. Leave empty when unknown: all desks are asked.",
        },
        places: { type: "array", maxItems: 4, items: { type: "string", maxLength: 60 }, description: "Specific places the visitor named, such as a train line or a stand." },
      },
    },
    execute: args => LostlinePage.page.saveReport(args),
  });
}
