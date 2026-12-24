// Plain words to search fields: what was lost, its colours, when, and where.
// Browser-safe (no Node imports). Lostline's page uses it to read a visitor's own words, so
// the route and the dates never depend on a model. The scripted demo model uses it too.
import { CATEGORIES, COLOURS, isoDay, parseDay } from "./catalog.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// Other words people use for each category. The category's own name always counts.
const CATEGORY_WORDS = {
  backpack: ["rucksack", "knapsack", "daypack", "school bag"],
  suitcase: ["luggage", "carry-on", "trolley case", "roller bag"],
  handbag: ["purse", "tote", "shoulder bag"],
  wallet: ["billfold", "card holder"],
  phone: ["mobile", "smartphone", "cellphone", "iphone"],
  keys: ["key", "keyring", "key ring"],
  umbrella: ["brolly"],
  jacket: ["coat", "hoodie", "parka", "raincoat"],
  scarf: ["scarves"],
  headphones: ["headset", "earphones", "earbuds", "airpods"],
  laptop: ["macbook", "computer"],
  "water bottle": ["bottle", "flask", "thermos"],
  glasses: ["spectacles", "sunglasses"],
  "id card": ["id", "student card", "staff card"],
  toy: ["teddy", "teddy bear", "stuffed animal", "plush", "doll"],
  book: ["novel", "paperback"],
};

const COLOUR_WORDS = {
  "dark blue": "navy", "navy blue": "navy", gray: "grey", violet: "purple", cream: "beige", golden: "gold",
};

const NUMBER_WORDS = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, "a couple of": 2, "a few": 3 };
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A pattern for a word or phrase, with an optional plural and either a space or a hyphen between words. */
function pattern(phrase) {
  const words = phrase.toLowerCase().split(/[\s-]+/).map(word => word.replace(/[^\p{L}\p{N}]/gu, ""));
  return `${words.join("[\\s-]*")}(?:e?s)?`;
}

/**
 * The category named first in some text.
 *
 * :param text: The visitor's words.
 * :return: One of CATEGORIES, or null when none is named.
 */
export function categoryFromWords(text) {
  let best = null;
  for (const category of CATEGORIES) {
    for (const word of [category, ...(CATEGORY_WORDS[category] || [])]) {
      const at = new RegExp(`(?<![\\p{L}\\p{N}])${pattern(word)}(?![\\p{L}\\p{N}])`, "iu").exec(text || "");
      if (at && (!best || at.index < best.index || (at.index === best.index && at[0].length > best.length))) {
        best = { category, index: at.index, length: at[0].length };
      }
    }
  }
  return best?.category || null;
}

/**
 * The colours named in some text, in order, at most three. "Blue Cab" is a company here,
 * not a colour.
 *
 * :param text: The visitor's words.
 * :return: A list of COLOURS.
 */
export function coloursFromWords(text) {
  const names = [...Object.keys(COLOUR_WORDS), ...COLOURS].sort((a, b) => b.length - a.length);
  const found = String(text || "").toLowerCase().replace(/\bblue\s+cabs?\b/g, "").match(new RegExp(`\\b(${names.join("|")})\\b`, "g")) || [];
  return [...new Set(found.map(name => COLOUR_WORDS[name] || name))].slice(0, 3);
}

/**
 * The days some words name, such as "yesterday", "two days ago", "on Friday" or "Dec 20".
 *
 * :param text: The visitor's words.
 * :param now: The current time.
 * :return: {lost_from, lost_to, understood}. With no day named, the last three days.
 */
export function daysFromWords(text, now = new Date()) {
  const said = String(text || "").toLowerCase();
  const today = parseDay(isoDay(now));
  const day = back => isoDay(new Date(today.getTime() - back * DAY_MS));
  const span = (from, to) => ({ lost_from: from, lost_to: to, understood: true });
  const back = value => Math.min(30, Number(value) || NUMBER_WORDS[value] || 3);

  const dates = (said.match(/\d{4}-\d{2}-\d{2}/g) || []).filter(parseDay).sort();
  if (dates.length) return span(dates[0], dates.at(-1));
  if (/day before yesterday/.test(said)) return span(day(2), day(2));
  if (/\byesterday\b|\blast night\b/.test(said)) return span(day(1), day(1));
  const count = `(\\d+|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})`;
  const ago = new RegExp(`\\b${count}\\s+days?\\s+ago`).exec(said);
  if (ago) return span(day(back(ago[1])), day(back(ago[1])));
  const recent = new RegExp(`\\b(?:last|past)\\s+${count}\\s+days?`).exec(said);
  if (recent) return span(day(back(recent[1])), day(0));
  if (/\b(last|past|this|a) week\b/.test(said)) return span(day(7), day(0));
  if (/\btoday\b|\btonight\b|\bthis (morning|afternoon|evening)\b|\bjust now\b|\bhours? ago\b/.test(said)) return span(day(0), day(0));
  const named = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS.join("|")})[a-z]*|(${MONTHS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?)\\b`).exec(said);
  if (named) {
    const month = MONTHS.indexOf(named[2] || named[3]);
    const date = new Date(Date.UTC(today.getUTCFullYear(), month, Number(named[1] || named[4])));
    if (date > today) date.setUTCFullYear(date.getUTCFullYear() - 1);
    if (date.getUTCMonth() === month) return span(isoDay(date), isoDay(date));
  }
  const weekday = WEEKDAYS.findIndex(name => new RegExp(`\\b${name}\\b`).test(said));
  if (weekday >= 0) {
    const since = (today.getUTCDay() - weekday + 7) % 7 || (/\blast\b/.test(said) ? 7 : 0);
    return span(day(since), day(since));
  }
  return { lost_from: day(3), lost_to: day(0), understood: false };
}

/**
 * The desks whose places or services some words mention, such as "flight" for an airport.
 *
 * :param text: The visitor's words.
 * :param desks: Desks with key and match_words.
 * :return: Their keys, in desk order.
 */
export function routeFromWords(text, desks) {
  return desks
    .filter(desk => desk.match_words.some(word => new RegExp(`(?<![\\p{L}\\p{N}])${pattern(word)}(?![\\p{L}\\p{N}])`, "iu").test(text || "")))
    .map(desk => desk.key);
}

/**
 * The desks' own places that some words name. "Line 2" names "Line 2 trains". A word that
 * only names an operator, such as "airport", names no place.
 *
 * :param text: The visitor's words.
 * :param desks: Desks with zones.
 * :return: Zone names, each once.
 */
export function zonesFromWords(text, desks) {
  const found = desks.flatMap(desk => desk.zones).filter(zone => {
    const phrase = zone.split(/\s+/).slice(0, 2).join(" ");
    return new RegExp(`(?<![\\p{L}\\p{N}])${pattern(phrase)}(?![\\p{L}\\p{N}])`, "iu").test(text || "");
  });
  return [...new Set(found)];
}

/**
 * Whether some words name an item by its reference, such as MET-E82M. Any dash will do, and
 * any capitals. Without the dash, "airport" would be the item AIR-PORT.
 *
 * :param text: The visitor's words.
 * :param item: The reference.
 */
export function namesItem(text, item) {
  const [letters, code] = item.split("-");
  // Only Latin letters and digits can make it another word: Korean writes "MET-E82M은".
  return new RegExp(`(?<![A-Z0-9])${letters}\\s?\\p{Pd}\\s?${code}(?![A-Z0-9])`, "iu").test((text || "").normalize("NFKC"));
}
