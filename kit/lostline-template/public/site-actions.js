// Registers Lostline's own actions for its assistant: get_lostline_state and search_desks.
// Both wrap the page object, so the assistant and the page's form follow the same rules.
import { CATEGORIES, COLOURS, isoDay } from "./js/catalog.js";
import { askDesks, routeFromWords } from "./js/desk-fanout.js";
import { LOSTLINE } from "./js/lostline-config.js";
import { LostlinePage } from "./js/lostline-page.js";

// Days from plain words: "today", "yesterday", "3 days ago", "last 3 days", or dates.
export function daysFromWords(when, now = new Date()) {
  const text = String(when || "").toLowerCase();
  const day = n => isoDay(new Date(now.getTime() - n * 86400000));
  const dates = text.match(/\d{4}-\d{2}-\d{2}/g);
  if (dates) return { lost_from: dates[0], lost_to: dates[dates.length - 1] };
  if (/\btoday\b|this morning|tonight/.test(text)) return { lost_from: day(0), lost_to: day(0) };
  if (/\byesterday\b|last night/.test(text)) return { lost_from: day(1), lost_to: day(1) };
  const ago = /(\d+)\s*days?\s*ago/.exec(text);
  if (ago) return { lost_from: day(Number(ago[1])), lost_to: day(Number(ago[1])) };
  const span = /(?:last|past)\s*(\d+)\s*days?/.exec(text);
  if (span) return { lost_from: day(Math.min(30, Number(span[1]))), lost_to: day(0) };
  if (/last week|past week/.test(text)) return { lost_from: day(7), lost_to: day(0) };
  return { lost_from: day(3), lost_to: day(0) };
}

export function registerActions(actions) {
  actions.register({
    name: "get_lostline_state",
    description: "Read today's date (and yesterday's), the lost-property desks Lostline can ask with their places, hours, phone and page link, the categories, and the saved report. Changes nothing. Call it before saving a report, to work out dates.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => LostlinePage.page.getState(),
  });
  actions.register({
    name: "search_desks",
    description: "The one step for a new lost-item description: saves the report, works out the route from the visitor's own words, and asks every lost-property desk on that route (a consent card for each, then that desk's own agent searches). Returns each desk's answer. Takes no personal details.",
    effect: "read",
    timeoutMs: 280000,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["category", "owner_words"],
      properties: {
        category: { type: "string", enum: CATEGORIES, description: "The closest category to what was lost." },
        colours: { type: "array", maxItems: 3, items: { type: "string", enum: COLOURS }, description: "Main colours the visitor named." },
        when: { type: "string", maxLength: 60, description: "When it was lost, in the visitor's words, such as yesterday, today, 2 days ago, or a date." },
        owner_words: { type: "string", maxLength: 600, description: "The visitor's own description, copied unchanged. Lostline reads the route from it." },
        places: { type: "array", maxItems: 4, items: { type: "string", maxLength: 60 }, description: "Specific places the visitor named, such as Line 2 or North Stand." },
      },
    },
    execute: async args => {
      const words = `${args.owner_words || ""} ${(args.places || []).join(" ")}`;
      const lines = [...words.matchAll(/\bline\s*(\d+)/gi)].map(m => `Line ${m[1]}`);
      // A place that only names an operator ("airport", "the metro") is the route, not a
      // zone: kept as a place it would narrow that desk's search to one area.
      const operatorOnly = p => routeFromWords(p).length > 0
        && String(p).toLowerCase().replace(/\b(the|a|an|at|in|on|by|airport|metro|subway|train|trains|station|stadium|arena|cab|taxi|blue)\b/g, "").trim() === "";
      const places = [...new Set([...(args.places || []).filter(p => !operatorOnly(p)), ...lines])].slice(0, 4);
      const route = routeFromWords(words);
      const saved = LostlinePage.page.saveReport({
        category: args.category,
        colours: args.colours || [],
        ...daysFromWords(args.when || args.owner_words),
        route,
        places,
      });
      if (!saved.ok) return saved;
      const answers = await askDesks(saved.desks_to_ask);
      return {
        ok: true,
        report: saved.report,
        desks_not_on_route: LOSTLINE.desks.filter(d => !saved.report.route.includes(d.key)).map(d => d.name),
        answers,
        next: "List each desk's matches (label, item_ref, found day, zone, question) and ask the visitor to answer the question of the item they think is theirs. Do not search the desks again.",
      };
    },
  });
}
