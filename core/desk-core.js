// Lostline desk core: the private business rules of one lost-property desk.
//
// This module runs only on the desk's own server (its /api functions). It holds the
// rules that must never run in a visitor's browser:
//   - search returns a coarse public view of an item, never its distinctive details, and
//     not even the question its owner must answer;
//   - ownership is checked against a private challenge answer, with a limit on attempts;
//   - a return request needs a claim token that only a correct answer produces.
// Everything here is deterministic. No model decides who owns an item.
import { createHmac, createHash, randomInt, timingSafeEqual } from "node:crypto";
import { CATEGORIES, COLOURS, COLOUR_FAMILY, checkQuery, isoDay, itemLabel, parseDay, readableDay } from "./catalog.js";
import { COUNTER_QUESTIONS } from "./counter-list.js";

export { CATEGORIES, COLOURS, checkQuery, isoDay, parseDay, readableDay };

export const MAX_MATCHES = 3;
// Items handed in at the demo counter come on top, so they never push a seeded item out.
export const MAX_HANDED_IN_MATCHES = 2;
export const MAX_ATTEMPTS = 3;
export const LOCK_MS = 15 * 60 * 1000;
export const MAX_ANSWER_WORDS = 12;
// An item is logged on the day it is found, so it may turn up a few days after the loss.
export const FOUND_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TOKEN_BUCKET_MS = 60 * 60 * 1000;

/** An item reference as the desk writes it, from however someone typed it. */
export function cleanRef(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20);
}

/**
 * The day an item was found: its own date, or its age in days for the demo's items, which
 * must always look recent.
 *
 * :param item: An inventory item with found_on or days_ago.
 * :param now: The current time as a Date.
 * :return: YYYY-MM-DD.
 */
export function foundOn(item, now) {
  if (item.found_on) {
    return item.found_on;
  }
  const today = parseDay(isoDay(now));
  return isoDay(new Date(today.getTime() - item.days_ago * DAY_MS));
}

/**
 * The public, coarse view of an item: what a desk may tell anyone. It never contains
 * the item's details, its question, its answer or its decoys.
 *
 * :param item: An inventory item.
 * :param now: The current time.
 * :return: The public view.
 */
export function publicView(item, now) {
  const day = foundOn(item, now);
  return {
    item_ref: item.id,
    label: itemLabel(item),
    category: item.category,
    colours: [...item.colours],
    found_on: day,
    found_day: readableDay(day),
    zone: item.zone,
  };
}

/**
 * An item with the question its owner must answer, for the desk's own claim form.
 *
 * :param items: The desk's items.
 * :param itemRef: The item reference.
 * :param now: The current time.
 * :return: {ok: true, ...public view, question} or a refusal.
 */
export function claimQuestion(items, itemRef, now) {
  const item = items.find(entry => entry.id === cleanRef(itemRef));
  if (!item) {
    return { ok: false, reason: "No item with that reference at this desk.", field: "item_ref" };
  }
  return { ok: true, ...publicView(item, now), question: item.question };
}

/**
 * Score one item against a normalized query. Returns -1 when it does not match.
 *
 * :param item: An inventory item.
 * :param query: A normalized query from checkQuery.
 * :param now: The current time.
 * :return: The score, higher is better, or -1.
 */
export function scoreItem(item, query, now) {
  if (item.category !== query.category) {
    return -1;
  }
  const found = parseDay(foundOn(item, now));
  if (found < query.from || found > new Date(query.to.getTime() + FOUND_GRACE_DAYS * DAY_MS)) {
    return -1;
  }
  let score = 1;
  if (query.colours.length) {
    let colourScore = 0;
    for (const wanted of query.colours) {
      for (const has of item.colours) {
        if (wanted === has) {
          colourScore = Math.max(colourScore, 3);
        } else if (COLOUR_FAMILY[wanted] === COLOUR_FAMILY[has]) {
          colourScore = Math.max(colourScore, 1);
        }
      }
    }
    if (colourScore === 0) {
      return -1;
    }
    score += colourScore;
  }
  const zoneWords = new Set(query.zones.flatMap(z => tokens(z)));
  if (tokens(item.zone).some(word => zoneWords.has(word))) {
    score += 1;
  }
  return score;
}

/** The public views of the items that fit a query best, newest first when they tie. */
function bestMatches(items, query, now, limit) {
  return items
    .map(item => ({ item, score: scoreItem(item, query, now) }))
    .filter(entry => entry.score >= 0)
    .sort((a, b) => b.score - a.score
      || foundOn(b.item, now).localeCompare(foundOn(a.item, now))
      || a.item.id.localeCompare(b.item.id))
    .slice(0, limit)
    .map(entry => publicView(entry.item, now));
}

/**
 * Search the desk's items and return a few coarse matches.
 *
 * :param inventory: The desk's items.
 * :param rawQuery: The search query.
 * :param now: The current time.
 * :param handedIn: Items handed in at the demo counter and not booked yet.
 * :return: {ok: true, today, matches, note} or a refusal.
 */
export function searchFound(inventory, rawQuery, now, handedIn = []) {
  const checked = checkQuery(rawQuery, now);
  if (!checked.ok) {
    return checked;
  }
  const matches = [
    ...bestMatches(handedIn, checked.query, now, MAX_HANDED_IN_MATCHES),
    ...bestMatches(inventory, checked.query, now, MAX_MATCHES),
  ];
  return {
    ok: true,
    today: isoDay(now),
    matches,
    note: matches.length
      ? "A search shows no details. To claim one, the owner answers a question about it in this desk's own form."
      : "Nothing here fits the category, colour and dates yet. Items can arrive days after they are lost.",
  };
}

/**
 * Make an item from what a visitor picked at the demo counter.
 *
 * :param desk: The desk config.
 * :param args: {category, colour, zone, question, answer}, each from a fixed list.
 * :param items: Every item the desk already has, so the new reference is unique.
 * :param now: The current time.
 * :return: {ok: true, item} or a refusal.
 */
export function handInItem(desk, args, items, now) {
  const question = COUNTER_QUESTIONS.find(entry => entry.id === args?.question);
  const answer = question?.answers.find(entry => entry.id === args?.answer);
  for (const [field, valid] of Object.entries({
    category: CATEGORIES.includes(args?.category),
    colour: COLOURS.includes(args?.colour),
    zone: desk.zones.includes(args?.zone),
    question: Boolean(question),
    answer: Boolean(answer),
  })) {
    if (!valid) {
      return { ok: false, reason: `Pick the ${field} from the list.`, field };
    }
  }
  let id;
  do {
    id = `${desk.prefix}-${Array.from({ length: 4 }, () => TOKEN_ALPHABET[randomInt(TOKEN_ALPHABET.length)]).join("")}`;
  } while (items.some(item => item.id === id));
  return {
    ok: true,
    item: {
      id,
      category: args.category,
      colours: [args.colour],
      found_on: isoDay(now),
      zone: args.zone,
      question: question.question,
      accept: [answer.accept],
      decoys: question.answers.filter(entry => entry !== answer).map(entry => entry.accept[0]),
      handed_in: true,
    },
  };
}

/**
 * Split text into lower-case words, dropping punctuation and a trailing plural "s".
 *
 * :param text: Any text.
 * :return: The words.
 */
export function tokens(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(word => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

/**
 * Edit distance of at most one, for small typing slips in longer words.
 *
 * :param a: A word.
 * :param b: Another word.
 * :return: True when the words are equal, or both have 5+ letters and differ by one edit.
 */
export function closeWord(a, b) {
  if (a === b) {
    return true;
  }
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) {
    return false;
  }
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    edits++;
    if (edits > 1) {
      return false;
    }
    if (a.length > b.length) {
      i++;
    } else if (b.length > a.length) {
      j++;
    } else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Check an answer against an item's private challenge. Every accept group needs one
 * word from the answer, no decoy word may appear, and the answer must be short, so a
 * list of guesses fails.
 *
 * :param item: An inventory item with accept (list of word lists) and decoys.
 * :param answer: The claimant's free-text answer.
 * :return: True when the answer is accepted.
 */
export function checkAnswer(item, answer) {
  const words = tokens(answer);
  if (!words.length || words.length > MAX_ANSWER_WORDS) {
    return false;
  }
  for (const decoy of item.decoys || []) {
    const decoyWords = tokens(decoy);
    if (decoyWords.length && decoyWords.every(d => words.some(w => closeWord(w, d)))) {
      return false;
    }
  }
  for (const group of item.accept) {
    const groupWords = group.flatMap(option => tokens(option));
    if (!words.some(w => groupWords.some(g => closeWord(w, g)))) {
      return false;
    }
  }
  return true;
}

/**
 * Counts answer attempts per item and caller, and locks after MAX_ATTEMPTS misses.
 * It counts in memory. The desk's store carries the counts to other copies of the
 * function, through restore.
 */
export class AttemptLimiter {
  constructor({ maxAttempts = MAX_ATTEMPTS, lockMs = LOCK_MS } = {}) {
    this.maxAttempts = maxAttempts;
    this.lockMs = lockMs;
    this.entries = new Map();
  }

  /**
   * Take over a count that another copy of the function saved, when it is higher.
   *
   * :param key: The item and caller key.
   * :param saved: {misses, lockedUntil}, or null when nothing is saved.
   */
  restore(key, saved) {
    if (saved && saved.misses > (this.entries.get(key)?.misses || 0)) {
      this.entries.set(key, saved);
    }
  }

  /**
   * Tell whether a key may try now.
   *
   * :param key: The item and caller key.
   * :param now: The current time.
   * :return: {allowed, attemptsLeft, retryAfterMinutes}.
   */
  status(key, now) {
    const entry = this.entries.get(key);
    if (!entry) {
      return { allowed: true, attemptsLeft: this.maxAttempts };
    }
    if (entry.lockedUntil && now.getTime() < entry.lockedUntil) {
      return { allowed: false, attemptsLeft: 0, retryAfterMinutes: Math.ceil((entry.lockedUntil - now.getTime()) / 60000) };
    }
    if (entry.lockedUntil) {
      this.entries.delete(key);
      return { allowed: true, attemptsLeft: this.maxAttempts };
    }
    return { allowed: true, attemptsLeft: this.maxAttempts - entry.misses };
  }

  /**
   * Record a missed answer. The last allowed miss locks the key.
   *
   * :param key: The item and caller key.
   * :param now: The current time.
   * :return: The attempts left after this miss.
   */
  miss(key, now) {
    const entry = this.entries.get(key) || { misses: 0, lockedUntil: 0 };
    entry.misses += 1;
    if (entry.misses >= this.maxAttempts) {
      entry.lockedUntil = now.getTime() + this.lockMs;
    }
    this.entries.set(key, entry);
    return Math.max(0, this.maxAttempts - entry.misses);
  }

  /**
   * Clear a key after a correct answer.
   *
   * :param key: The item and caller key.
   */
  clear(key) {
    this.entries.delete(key);
  }
}

/**
 * Make a short claim token for an item, valid in this hour and the next.
 *
 * :param secret: The desk's server secret.
 * :param itemRef: The item reference.
 * :param now: The current time.
 * :return: A token such as "K7Q2-M9XD-4PLA".
 */
export function makeClaimToken(secret, itemRef, now) {
  return tokenFor(secret, itemRef, Math.floor(now.getTime() / TOKEN_BUCKET_MS));
}

function tokenFor(secret, itemRef, bucket) {
  const mac = createHmac("sha256", secret).update(`claim|${itemRef}|${bucket}`).digest();
  let text = "";
  for (let i = 0; i < 12; i++) {
    text += TOKEN_ALPHABET[mac[i] % TOKEN_ALPHABET.length];
  }
  return `${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8, 12)}`;
}

/**
 * Check a claim token. It accepts the token for this hour or the previous one, written
 * in any case, with or without dashes and spaces.
 *
 * :param secret: The desk's server secret.
 * :param itemRef: The item reference.
 * :param token: The token the claimant gives.
 * :param now: The current time.
 * :return: True when the token is valid for the item.
 */
export function checkClaimToken(secret, itemRef, token, now) {
  const given = String(token || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (given.length !== 12) {
    return false;
  }
  const bucket = Math.floor(now.getTime() / TOKEN_BUCKET_MS);
  for (const b of [bucket, bucket - 1]) {
    const expected = tokenFor(secret, itemRef, b).replace(/-/g, "");
    if (timingSafeEqual(Buffer.from(expected), Buffer.from(given))) {
      return true;
    }
  }
  return false;
}

/** The key that wrong answers are counted under: one item, one caller. */
export function attemptKey(itemRef, clientKey) {
  return `${cleanRef(itemRef)}|${clientKey}`;
}

/**
 * Verify ownership of an item with the claimant's answer.
 *
 * :param items: The desk's items.
 * :param args: {item_ref, answer}.
 * :param env: {limiter, clientKey, secret, desk, now}.
 * :return: The result for the desk's own form. It never contains the expected answer.
 */
export function verifyOwnership(items, args, env) {
  const answer = String(args?.answer || "");
  const item = items.find(entry => entry.id === cleanRef(args?.item_ref));
  if (!item) {
    return { ok: false, reason: "No item with that reference at this desk.", field: "item_ref" };
  }
  if (!answer.trim()) {
    return { ok: false, reason: "Give the owner's answer to the item's question.", field: "answer" };
  }
  const key = attemptKey(item.id, env.clientKey);
  const status = env.limiter.status(key, env.now);
  if (!status.allowed) {
    return {
      ok: true,
      result: "locked",
      item_ref: item.id,
      retry_after_minutes: status.retryAfterMinutes,
      note: `Too many wrong answers for this item. Try again in ${status.retryAfterMinutes} minutes, or visit the desk with ID.`,
    };
  }
  if (checkAnswer(item, answer)) {
    env.limiter.clear(key);
    return {
      ok: true,
      result: "verified",
      item_ref: item.id,
      label: publicView(item, env.now).label,
      claim_token: makeClaimToken(env.secret, item.id, env.now),
      pickup_options: pickupSlots(env.desk, env.now),
    };
  }
  const left = env.limiter.miss(key, env.now);
  return {
    ok: true,
    result: left === 0 ? "locked" : "not_verified",
    item_ref: item.id,
    attempts_left: left,
    note: left === 0
      ? `That answer does not match, and this item is now locked for ${Math.round(LOCK_MS / 60000)} minutes.`
      : `That does not match. Did you add its colour or material? If you did, this may be someone else's. ${left} attempt${left === 1 ? "" : "s"} left.`,
  };
}

/**
 * The next pickup slots at the desk counter, from its opening hours, plus courier.
 *
 * :param desk: The desk config with hours {days: [0-6], open: "HH:MM", close: "HH:MM"}.
 * :param now: The current time.
 * :return: Up to 6 slot ids with labels, such as {id: "2026-12-12T10:00", label}.
 */
export function pickupSlots(desk, now) {
  const slots = [];
  const today = parseDay(isoDay(now));
  for (let d = 1; d <= 7 && slots.length < 6; d++) {
    const day = new Date(today.getTime() + d * DAY_MS);
    if (!desk.hours.days.includes(day.getUTCDay())) {
      continue;
    }
    const open = Number(desk.hours.open.slice(0, 2));
    const close = Number(desk.hours.close.slice(0, 2));
    for (const hour of [open + 1, Math.floor((open + close) / 2), close - 1]) {
      if (slots.length >= 6) {
        break;
      }
      const time = `${String(hour).padStart(2, "0")}:00`;
      const dayText = isoDay(day);
      if (!slots.some(s => s.id === `${dayText}T${time}`)) {
        slots.push({ id: `${dayText}T${time}`, label: `${readableDay(dayText)}, ${time} at the counter` });
      }
    }
  }
  if (desk.courier) {
    slots.push({ id: "courier", label: desk.courier });
  }
  return slots;
}

/**
 * Make a return request. The request id comes from the item and claim token, so the
 * same request sent twice gets the same receipt. The contact details are checked and
 * then forgotten: this demo desk keeps none.
 *
 * :param items: The desk's items.
 * :param desk: The desk config.
 * :param args: {item_ref, claim_token, slot, contact: {name, phone, email, address}}.
 * :param env: {secret, now}.
 * :return: {ok: true, receipt} or a refusal with field. The receipt has no contact details.
 */
export function requestReturn(items, desk, args, env) {
  const item = items.find(entry => entry.id === cleanRef(args?.item_ref));
  if (!item) {
    return { ok: false, reason: "No item with that reference at this desk.", field: "item_ref" };
  }
  if (!checkClaimToken(env.secret, item.id, args?.claim_token, env.now)) {
    return { ok: false, reason: "Too much time has passed since your answer. Answer the item's question again.", field: "claim_token" };
  }
  const slot = pickupSlots(desk, env.now).find(option => option.id === args?.slot);
  if (!slot) {
    return { ok: false, reason: "Pick one of the pickup options the desk offers.", field: "slot" };
  }
  const contactProblem = checkContact(args?.contact || {}, slot);
  if (contactProblem) {
    return contactProblem;
  }
  const digest = createHash("sha256")
    .update(`${desk.id}|${item.id}|${String(args.claim_token).toUpperCase().replace(/[^A-Z0-9]/g, "")}`)
    .digest();
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += TOKEN_ALPHABET[digest[i] % TOKEN_ALPHABET.length];
  }
  const { label, category, colours } = publicView(item, env.now);
  return {
    ok: true,
    receipt: {
      request_id: `${desk.prefix}-R-${code}`,
      item_ref: item.id,
      label,
      category,
      colours,
      slot: slot.id,
      pickup: slot.id === "courier" ? slot.label : `${slot.label}, ${desk.location}`,
      desk: desk.name,
      bring: slot.id === "courier" ? "Keep your phone on: the courier calls before delivery." : "Bring photo ID that matches the name you gave.",
    },
  };
}

/** What is wrong with the owner's contact details, as a refusal, or null when they are fine. */
function checkContact(contact, slot) {
  const name = String(contact.name || "").trim();
  const phone = String(contact.phone || "").trim();
  const email = String(contact.email || "").trim();
  if (name.length < 2 || name.length > 80) {
    return { ok: false, reason: "Enter your full name (2 to 80 characters).", field: "name" };
  }
  if (!/^[+()\d\s-]{7,20}$/.test(phone) || phone.replace(/\D/g, "").length < 7) {
    return { ok: false, reason: "Enter a phone number with at least 7 digits.", field: "phone" };
  }
  if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120)) {
    return { ok: false, reason: "Enter a valid email, or leave it empty.", field: "email" };
  }
  if (slot.id === "courier" && String(contact.address || "").trim().length < 8) {
    return { ok: false, reason: "Enter the delivery address for the courier.", field: "address" };
  }
  return null;
}
