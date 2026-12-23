// Turns a desk's own list of found items, a CSV file from any spreadsheet, into the kit's
// items. The column "answer" is what only the owner knows: "brass/gold + whistle" means
// brass or gold, and whistle. docs/PUBLISH_YOUR_DESK.md describes every column.
import { createHash } from "node:crypto";
import { itemLabel, parseDay } from "../core/catalog.js";
import { tokens } from "../core/desk-core.js";
import { categoryFromWords, coloursFromWords, daysFromWords } from "../core/words.js";

const COLUMNS = ["found_on", "item", "colours", "place", "question", "answer", "wrong_answers"];
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Read the items.
 *
 * :param text: The CSV text. Its first row names the columns.
 * :param desk: The desk's facts.
 * :param now: The current time.
 * :return: {items, problems, expired}. A row with a problem is left out and named in
 *   problems. expired counts the rows past the desk's holding period.
 */
export function itemsFromCsv(text, desk, now = new Date()) {
  const [head = [], ...rows] = csvRows(text);
  const missing = COLUMNS.filter(name => !head.includes(name));
  if (missing.length) throw new Error(`The first row of the CSV file must also name: ${missing.join(", ")}.`);
  const items = [];
  const problems = [];
  let expired = 0;
  rows.forEach((cells, index) => {
    const row = Object.fromEntries(head.map((name, at) => [name, cells[at] || ""]));
    const item = readItem(row, desk, now);
    const problem = problemWith(item, desk, now);
    if (problem) {
      problems.push(`Row ${index + 2}: ${problem}`);
    } else if (now - parseDay(item.found_on) > desk.holding_days * DAY_MS) {
      expired += 1;
    } else {
      items.push({ id: newId(row, desk, items), ...item });
    }
  });
  return { items, problems, expired };
}

/** Split CSV text into rows of cells, without the empty rows. */
function csvRows(text) {
  const rows = [[]];
  for (const [, quoted, plain, end] of text.replace(/^\uFEFF/, "").matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    rows.at(-1).push((quoted?.replaceAll('""', '"') ?? plain).trim());
    if (end !== ",") rows.push([]);
  }
  return rows.filter(cells => cells.some(Boolean));
}

const words = text => text.toLowerCase().split("/").map(word => word.trim()).filter(Boolean);

function readItem(row, desk, now) {
  const found = daysFromWords(row.found_on, now);
  return {
    category: categoryFromWords(row.item),
    colours: coloursFromWords(row.colours),
    found_on: found.understood ? found.lost_from : null,
    zone: desk.zones.find(zone => zone.toLowerCase() === row.place.toLowerCase()),
    question: row.question,
    accept: row.answer.split("+").map(words).filter(group => group.length),
    decoys: words(row.wrong_answers),
  };
}

function problemWith(item, desk, now) {
  if (!item.category) return "item: use a common word, such as backpack, phone or umbrella.";
  if (!item.colours.length) return "colours: name at least one basic colour.";
  if (!parseDay(item.found_on) || parseDay(item.found_on) > now) return "found_on: write a past date, such as 2026-12-20 or yesterday.";
  if (!item.zone) return `place: use one of the desk's places: ${desk.zones.join(", ")}.`;
  if (!/^.{5,120}\?$/.test(item.question)) return "question: write a short question that ends with a question mark.";
  if (!item.accept.length || item.accept.flat().some(word => tokens(word).length !== 1)) return "answer: use single words, such as brass/gold + whistle.";
  const open = tokens(`${itemLabel(item)} ${item.zone} ${item.question}`);
  if (item.accept.every(group => group.some(word => open.includes(...tokens(word))))) return "answer: anyone could give it, because the search result or the question already says it.";
  return null;
}

/** The same row gets the same reference every time, so links to an item keep working. */
function newId({ found_on, item, colours, place, question }, desk, items) {
  for (let turn = 0; ; turn += 1) {
    const hash = createHash("sha256").update(JSON.stringify([desk.id, found_on, item, colours, place, question, turn])).digest();
    const id = `${desk.prefix}-${[...hash.subarray(0, 4)].map(byte => LETTERS[byte % LETTERS.length]).join("")}`;
    if (!items.some(other => other.id === id)) return id;
  }
}
