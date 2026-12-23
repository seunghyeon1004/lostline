// Lostline shared catalog: categories, colours, dates and the search query rules.
// Browser-safe (no Node imports). Lostline's page and every desk's server use the same
// rules, so a report the page accepts is a search the desk accepts.

export const CATEGORIES = [
  "backpack", "suitcase", "handbag", "wallet", "phone", "keys", "umbrella", "jacket",
  "scarf", "headphones", "laptop", "water bottle", "glasses", "id card", "toy", "book",
];

export const COLOURS = [
  "black", "grey", "white", "blue", "navy", "red", "green", "yellow", "orange", "pink",
  "purple", "brown", "beige", "silver", "gold",
];

// Colours people mix up. A family match scores lower than an exact match.
export const COLOUR_FAMILY = {
  black: "dark", navy: "blue", blue: "blue", grey: "grey", silver: "grey", white: "light",
  beige: "light", red: "red", pink: "red", orange: "orange", yellow: "yellow", gold: "yellow",
  green: "green", purple: "purple", brown: "brown",
};

/** What an item is called in public, such as "Blue and grey backpack". */
export function itemLabel({ colours, category }) {
  const text = `${colours.join(" and ")} ${category}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Format a date as YYYY-MM-DD in UTC (Port Calder keeps UTC).
 *
 * :param date: A Date.
 * :return: The ISO day.
 */
export function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

/** The ISO day some days before now. */
export function daysAgo(days, now = new Date()) {
  return isoDay(new Date(now.getTime() - days * DAY_MS));
}

/**
 * Give the weekday and readable form of an ISO day, such as "Thu, Dec 10, 2026".
 *
 * :param day: YYYY-MM-DD.
 * :return: The readable day.
 */
export function readableDay(day) {
  const date = new Date(`${day}T12:00:00Z`);
  return date.toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

/**
 * Parse a YYYY-MM-DD string strictly.
 *
 * :param value: The string.
 * :return: The day as a UTC midnight Date, or null when it is not a real date.
 */
export function parseDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || isoDay(date) !== value) {
    return null;
  }
  return date;
}

/**
 * Check a search query and turn it into a normalized form, or refuse it.
 *
 * :param query: {category, colours, lost_from, lost_to, zones}.
 * :param now: The current time.
 * :return: {ok: true, query} or {ok: false, reason, field}.
 */
export function checkQuery(query, now) {
  if (!query || typeof query !== "object") {
    return { ok: false, reason: "Send the search as an object.", field: "query" };
  }
  if (!CATEGORIES.includes(query.category)) {
    return { ok: false, reason: `Category must be one of: ${CATEGORIES.join(", ")}.`, field: "category" };
  }
  const colours = Array.isArray(query.colours) ? query.colours : [];
  if (colours.length > 3 || colours.some(c => !COLOURS.includes(c))) {
    return { ok: false, reason: `Give up to 3 colours from: ${COLOURS.join(", ")}.`, field: "colours" };
  }
  const from = parseDay(query.lost_from);
  if (!from) {
    return { ok: false, reason: "lost_from must be a date as YYYY-MM-DD.", field: "lost_from" };
  }
  const to = query.lost_to === undefined ? from : parseDay(query.lost_to);
  if (!to) {
    return { ok: false, reason: "lost_to must be a date as YYYY-MM-DD.", field: "lost_to" };
  }
  if (to < from) {
    return { ok: false, reason: "lost_to is before lost_from.", field: "lost_to" };
  }
  const today = parseDay(isoDay(now));
  if (from > today) {
    return { ok: false, reason: "lost_from is in the future.", field: "lost_from" };
  }
  if ((to - from) / DAY_MS > 31) {
    return { ok: false, reason: "Search a window of 31 days or less.", field: "lost_to" };
  }
  const zones = Array.isArray(query.zones) ? query.zones.filter(z => typeof z === "string").slice(0, 8) : [];
  return { ok: true, query: { category: query.category, colours, from, to, zones } };
}
