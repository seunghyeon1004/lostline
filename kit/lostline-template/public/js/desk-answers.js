// What Lostline takes over from a desk's server: only parts that it can check against what it
// knows, put into its own words. The rest of an answer, and everything a desk's agent says,
// reaches neither Lostline's model nor the page's own text.
import { CATEGORIES, COLOURS, itemLabel, parseDay, readableDay } from "./catalog.js";

// Why nothing was booked: the codes that a desk's claim form gives, and what they mean.
const PROBLEMS = {
  closed: () => "You closed the desk's form, so nothing was booked.",
  locked: desk => `The desk locked this item after three wrong answers, so nothing was booked. Try again later, or call the desk: ${desk.phone}.`,
  time_over: (desk, page) => `Time ran out in the desk's window, so nothing was booked. The desk's own page has no time limit: ${page}`,
  own_page: (desk, page) => `You went on to the desk's own page, so book the return there: ${page}`,
};
// The runtime's words for a window that never got as far as the desk's form.
const NOT_OPENED = /not started|no action was sent|^Action bridge closed\.$/;

/** An item's reference and label, or null when a part of it cannot be right. */
function checkedItem(desk, { item_ref, category, colours }) {
  const valid = new RegExp(`^${desk.prefix}-[A-Z2-9]{4}$`).test(item_ref)
    && CATEGORIES.includes(category)
    && Array.isArray(colours) && colours.length > 0 && colours.every(colour => COLOURS.includes(colour));
  return valid ? { item_ref, label: itemLabel({ colours, category }) } : null;
}

/** One match of a search, or null. */
export function checkedMatch(desk, match) {
  const { found_on, zone } = match;
  const item = checkedItem(desk, match);
  return item && parseDay(found_on) && desk.zones.includes(zone) ? { ...item, found_day: readableDay(found_on), zone } : null;
}

/** The booked return of the item that the visitor claimed, or null. */
function checkedReceipt(desk, claimed, receipt) {
  const { request_id, slot } = receipt;
  const item = receipt.item_ref === claimed && checkedItem(desk, receipt);
  const [day, time] = String(slot).split("T");
  const atCounter = parseDay(day) && /^\d\d:\d\d$/.test(time) && `${readableDay(day)}, ${time} at the counter, ${desk.location}`;
  const pickup = slot === "courier" ? desk.courier : atCounter;
  return item && pickup && new RegExp(`^${desk.prefix}-R-[A-Z0-9]{6}$`).test(request_id) ? { ...item, request_id, pickup } : null;
}

/**
 * How a claim ended.
 *
 * :param item: The item's reference, as on the visitor's card.
 * :param receipt: The runtime's receipt for the desk's action, or nothing if it never ran.
 * :return: {booked, status, text}: the checked return if there is one, a few words for the
 *   desk's stop, and what Lostline's model reads and the visitor hears.
 */
export function claimOutcome(desk, item, receipt) {
  const nothing = text => ({ booked: null, status: "Nothing booked", text });
  const page = `${desk.page}?claim=${item}`;
  const { status, result, error } = receipt || {};
  if (!receipt || NOT_OPENED.test(error)) return nothing(`The desk's window did not open, so nothing was booked. You can also claim the item on the desk's own page: ${page}`);
  const booked = status === "succeeded" && result.ok ? checkedReceipt(desk, item, result) : null;
  if (booked) {
    const bring = result.slot === "courier" ? "Keep your phone on for the courier." : "Bring photo ID that matches the name you gave.";
    return { booked, status: "Return booked", text: `Your return is booked at ${desk.name}. Request number **${booked.request_id}**. Pickup: ${booked.pickup}. ${bring}` };
  }
  if (status !== "succeeded" || result.ok || result.problem === "unsure") {
    return { booked: null, status: "Not known if booked", text: `I do not know whether ${desk.name} booked the return. Please call the desk, ${desk.phone}, before you try again.` };
  }
  const known = Object.hasOwn(PROBLEMS, result.problem) && PROBLEMS[result.problem];
  return nothing(known ? known(desk, page) : `The desk could not go on with this claim, so nothing was booked. If the item is yours, call the desk: ${desk.phone}.`);
}
