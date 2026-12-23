// The lost-item report: what was lost, when, and on which route. It holds no name, phone
// number or other personal detail, so this browser can remember it between visits.
import { checkQuery, itemLabel, readableDay } from "./catalog.js";
import { DESKS } from "./lostline-config.js";
import { daysFromWords, routeFromWords, zonesFromWords } from "./words.js";

const KEY = "lostline-report-v1";
// What the runtime's consent card shows of a request, so the visitor sees all of it.
const CARD_LENGTH = 140;

/**
 * Make a report from the visitor's words. The model picks the category and colours; the
 * route, the places and the days are read here, so they do not depend on the model.
 *
 * :param args: {category, colours, when, owner_words}.
 * :return: {ok: true, report} or a refusal with the reason.
 */
export function reportFromWords({ category, colours = [], when = "", owner_words: words }) {
  const said = daysFromWords(when);
  const { lost_from, lost_to } = said.understood ? said : daysFromWords(words);
  const route = routeFromWords(words, DESKS);
  const report = { category, colours, lost_from, lost_to, route: route.length ? route : DESKS.map(desk => desk.key), zones: zonesFromWords(words, DESKS) };
  const checked = checkQuery(report, new Date());
  return checked.ok ? { ok: true, report } : checked;
}

/** The report in a few words, such as "Blue backpack, lost Tue, Dec 22, 2026". */
export function describeReport({ category, colours, lost_from: from, lost_to: to }) {
  return `${itemLabel({ category, colours })}, lost ${readableDay(from)}${from === to ? "" : ` to ${readableDay(to)}`}`;
}

/**
 * The only thing a desk is sent when Lostline searches: the kind of item, its colours, the
 * days, and the places that are that desk's own.
 *
 * :return: {text, args}: the message on the consent card, and the same search as the
 *   arguments of the desk's own search action.
 */
export function searchFor({ category, colours, lost_from, lost_to, zones }, desk) {
  const args = { category, ...(colours.length && { colours }), lost_from, lost_to };
  const text = `SEARCH category=${category}${colours.length ? ` colours=${colours.join(",")}` : ""} from=${lost_from} to=${lost_to}`;
  const places = zones.filter(zone => desk.zones.includes(zone));
  const withPlaces = `${text} zones=${places.join(",")}`;
  return places.length && withPlaces.length <= CARD_LENGTH ? { text: withPlaces, args: { ...args, zones: places } } : { text, args };
}

/**
 * What this browser remembers: the report, the desks asked about it (host: yes or no), the
 * items already shown for it, when the desks were last asked, and the returns booked.
 * Storage can be off, so nothing depends on it.
 */
export class Memory {
  constructor() {
    this.report = null;
    this.asked = {};
    this.seen = [];
    this.checkedAt = null;
    this.returns = [];
    try {
      Object.assign(this, JSON.parse(localStorage.getItem(KEY)));
    } catch {
      // Start empty.
    }
  }

  save(changes) {
    Object.assign(this, changes);
    try {
      localStorage.setItem(KEY, JSON.stringify(this));
    } catch {
      // Kept for this visit only.
    }
  }

  forgetReport() {
    this.save({ report: null, asked: {}, seen: [], checkedAt: null });
  }
}
