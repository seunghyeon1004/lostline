// A desk's public facts: desk.json in a desk's own folder, and desk-info.json on its site.
// They end up in a caller's page and in its assistant's instructions, so each one has a
// fixed form: short, one line, no markup. A form cannot tell a name from an order, so a
// person reads the facts before a desk is added.
const PLAIN = /^[\p{L}\p{N} .,:;'&()+/-]{2,120}$/u;
const ICONS = ["plane", "train", "bus", "ferry", "taxi", "stadium", "bag"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const text = value => typeof value === "string" && PLAIN.test(value);
const list = (value, most, test) => Array.isArray(value) && value.length > 0 && value.length <= most && value.every(test);

const RULES = {
  id: [value => /^[a-z][a-z0-9_]{2,30}$/.test(value), "small letters, digits and _, such as harbour_ferry"],
  key: [value => /^[a-z]{2,12}$/.test(value), "one word for this kind of operator, such as ferry"],
  match_words: [value => list(value, 12, word => text(word) && word.length <= 30), "up to 12 words that tell a visitor's route, such as ferry or pier"],
  network: [value => /^[a-z][a-z0-9_]{2,40}_desk$/.test(value), "the agent network's name, such as harbour_ferry_desk"],
  project: [value => /^[a-z0-9][a-z0-9-]{2,60}$/.test(value), "the folder and hosting project name, such as harbour-ferry-lost"],
  prefix: [value => /^[A-Z]{3}$/.test(value), "three capital letters that start every item reference, such as FER"],
  name: [text, "the desk's name"],
  short: [value => text(value) && value.length <= 20, "a short name, such as Ferry"],
  operator: [text, "who runs the desk"],
  city: [text, "the town or city, such as Porto"],
  zones: [value => list(value, 12, text), "up to 12 places where things are found"],
  hours: [value => list(value?.days, 7, day => Number.isInteger(day) && day >= 0 && day <= 6) && TIME.test(value.open) && TIME.test(value.close) && text(value.text), '{"days": [1,2,3,4,5], "open": "09:00", "close": "17:00", "text": "Monday to Friday, 09:00 to 17:00"}, with 0 for Sunday'],
  holding_days: [value => Number.isInteger(value) && value >= 1 && value <= 365, "how many days the desk keeps an item"],
  phone: [value => /^[+()\d\s-]{7,20}$/.test(value), "a phone number"],
  courier: [value => value === null || text(value), "what a courier costs and where it goes, or null for pickup only"],
  location: [text, "where the counter is"],
  theme: [value => /^#[0-9a-f]{6}$/i.test(value), "the desk's colour, dark enough for white text, such as #155e75"],
  icon: [value => ICONS.includes(value), `the sign beside its name: ${ICONS.join(", ")}`],
};
export const FACTS = Object.keys(RULES);

/**
 * Check a desk's facts.
 *
 * :param desk: The facts, from desk.json or desk-info.json.
 * :return: The facts and nothing else that came with them.
 * :raises Error: With one line for each fact that is missing or not in its form.
 */
export function checkFacts(desk) {
  const problems = FACTS.filter(name => !RULES[name][0](desk?.[name])).map(name => `  ${name}: ${RULES[name][1]}`);
  if (problems.length) throw new Error(`These facts are missing or not in the right form:\n${problems.join("\n")}`);
  return Object.fromEntries(FACTS.map(name => [name, desk[name]]));
}

/** Read and check the facts a desk's site publishes. */
export async function readFacts(origin) {
  const url = `${new URL(origin).origin}/desk-info.json`;
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}.`);
  return checkFacts(await response.json());
}
