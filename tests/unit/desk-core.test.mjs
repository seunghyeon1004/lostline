import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  AttemptLimiter, checkAnswer, checkClaimToken, checkQuery, closeWord, isoDay, makeClaimToken,
  MAX_MATCHES, pickupSlots, publicView, requestReturn, searchFound, tokens, verifyOwnership,
} from "../../core/desk-core.js";

const NOW = new Date("2026-12-11T10:30:00Z");
const SECRET = "test-secret-not-real";
const config = JSON.parse(await readFile(new URL("../../kit/desks.config.json", import.meta.url), "utf8"));
const inventories = {};
for (const desk of config.desks) {
  inventories[desk.id] = JSON.parse(await readFile(new URL(`../../data/inventory/${desk.id}.json`, import.meta.url), "utf8")).items;
}
const metro = inventories.calder_metro;
const metroDesk = config.desks.find(d => d.id === "calder_metro");
const hero = metro.find(i => i.demo === "hero");

function secretStrings(item) {
  const words = new Set();
  for (const group of item.accept) for (const w of group) words.add(w.toLowerCase());
  for (const d of item.decoys) words.add(d.toLowerCase());
  return words;
}

test("inventory has 160 fictional items with unique ids and valid fields", () => {
  const ids = new Set();
  let count = 0;
  for (const [id, items] of Object.entries(inventories)) {
    const desk = config.desks.find(d => d.id === id);
    for (const item of items) {
      count++;
      assert.ok(!ids.has(item.id), `duplicate ${item.id}`);
      ids.add(item.id);
      assert.ok(item.id.startsWith(`${desk.prefix}-`));
      assert.ok(desk.zones.includes(item.zone), `${item.id} zone`);
      assert.ok(item.days_ago >= 0 && item.days_ago < desk.holding_days);
      assert.ok(item.accept.length >= 1 && item.question.endsWith("?"));
    }
  }
  assert.equal(count, 160);
});

test("search finds the hero backpack with coarse fields only", () => {
  const result = searchFound(metro, { category: "backpack", colours: ["blue"], lost_from: "2026-12-10", lost_to: "2026-12-10", zones: ["Line 2"] }, NOW);
  assert.equal(result.ok, true);
  assert.equal(result.matches[0].item_ref, hero.id);
  assert.deepEqual(Object.keys(result.matches[0]).sort(), ["category", "colours", "found_day", "found_on", "item_ref", "label", "question", "zone"]);
  assert.equal(result.matches[0].found_on, "2026-12-10");
  assert.equal(result.matches[0].label, "Blue backpack");
});

test("property: no search result at any desk ever contains a private answer, decoy or detail", () => {
  for (const [, items] of Object.entries(inventories)) {
    const byId = new Map(items.map(i => [i.id, i]));
    for (const category of new Set(items.map(i => i.category))) {
      for (const colours of [[], ["blue"], ["black"], ["red", "silver"]]) {
        const r = searchFound(items, { category, colours, lost_from: "2026-11-11", lost_to: "2026-12-11" }, NOW);
        assert.equal(r.ok, true);
        assert.ok(r.matches.length <= MAX_MATCHES);
        for (const m of r.matches) {
          const item = byId.get(m.item_ref);
          const text = JSON.stringify(m).toLowerCase();
          assert.ok(!text.includes(item.details.toLowerCase().split(": ")[1].replace(/\.$/, "")), `${m.item_ref} leaks details`);
          for (const word of secretStrings(item)) {
            // A secret word may coincide with a public colour or category, such as "orange".
            if (item.colours.includes(word) || item.category.includes(word) || item.question.toLowerCase().includes(word) || item.zone.toLowerCase().includes(word)) continue;
            assert.ok(!tokens(text).includes(word), `${m.item_ref} leaks "${word}"`);
          }
        }
      }
    }
  }
});

test("search refuses bad input without throwing", () => {
  assert.equal(checkQuery({ category: "spaceship", lost_from: "2026-12-10" }, NOW).field, "category");
  assert.equal(checkQuery({ category: "phone", colours: ["plaid"], lost_from: "2026-12-10" }, NOW).field, "colours");
  assert.equal(checkQuery({ category: "phone", lost_from: "2026-02-30" }, NOW).field, "lost_from");
  assert.equal(checkQuery({ category: "phone", lost_from: "2026-12-12" }, NOW).field, "lost_from");
  assert.equal(checkQuery({ category: "phone", lost_from: "2026-12-10", lost_to: "2026-12-09" }, NOW).field, "lost_to");
  assert.equal(checkQuery({ category: "phone", lost_from: "2026-10-01", lost_to: "2026-12-10" }, NOW).field, "lost_to");
  assert.equal(searchFound(metro, null, NOW).ok, false);
});

test("search filters by colour family and date window", () => {
  const none = searchFound(metro, { category: "backpack", colours: ["yellow"], lost_from: "2026-12-10" }, NOW);
  assert.equal(none.matches.length, 0);
  const family = searchFound(metro, { category: "backpack", colours: ["navy"], lost_from: "2026-12-09", lost_to: "2026-12-10" }, NOW);
  assert.ok(family.matches.some(m => m.item_ref === hero.id), "navy finds blue as a family match");
  const old = searchFound(metro, { category: "backpack", colours: ["blue"], lost_from: "2026-12-11" }, NOW);
  assert.ok(!old.matches.some(m => m.item_ref === hero.id), "found before the loss day is excluded");
});

test("answer check: right answers pass, wrong, shotgun and decoy answers fail", () => {
  for (const ok of ["a small brass whistle", "Brass whistle", "gold whistle", "a metal wistle", "BRASS WHISTLES"]) {
    assert.equal(checkAnswer(hero, ok), true, ok);
  }
  for (const bad of ["a whistle", "brass", "red carabiner", "brass whistle and a red carabiner", "teddy bear", "", "whistle brass gold metal copper one two three four five six seven eight"]) {
    assert.equal(checkAnswer(hero, bad), false, bad);
  }
  assert.equal(closeWord("whistle", "wistle"), true);
  assert.equal(closeWord("bear", "beer"), false);
});

test("verify: correct answer gives a claim token; three misses lock the item", () => {
  const limiter = new AttemptLimiter();
  const env = { limiter, clientKey: "ip-a", secret: SECRET, desk: metroDesk, now: NOW };
  const miss1 = verifyOwnership(metro, { item_ref: hero.id, answer: "a red carabiner" }, env);
  assert.deepEqual([miss1.result, miss1.attempts_left], ["not_verified", 2]);
  assert.ok(!JSON.stringify(miss1).includes("whistle"));
  verifyOwnership(metro, { item_ref: hero.id, answer: "keyring" }, env);
  const miss3 = verifyOwnership(metro, { item_ref: hero.id, answer: "tag" }, env);
  assert.equal(miss3.result, "locked");
  const fourth = verifyOwnership(metro, { item_ref: hero.id, answer: "brass whistle" }, env);
  assert.equal(fourth.result, "locked", "even the right answer is refused while locked");
  // Another caller is not locked out by the first caller's misses.
  const other = verifyOwnership(metro, { item_ref: hero.id, answer: "brass whistle" }, { ...env, clientKey: "ip-b" });
  assert.equal(other.result, "verified");
  assert.equal(other.claim_token, makeClaimToken(SECRET, hero.id, NOW));
  assert.ok(other.pickup_options.length > 0);
  // After the lock time, the first caller may try again.
  const later = verifyOwnership(metro, { item_ref: hero.id, answer: "brass whistle" }, { ...env, now: new Date(NOW.getTime() + 16 * 60000) });
  assert.equal(later.result, "verified");
});

test("verify refuses unknown items and empty answers", () => {
  const env = { limiter: new AttemptLimiter(), clientKey: "x", secret: SECRET, desk: metroDesk, now: NOW };
  assert.equal(verifyOwnership(metro, { item_ref: "MET-ZZZZ", answer: "x" }, env).field, "item_ref");
  assert.equal(verifyOwnership(metro, { item_ref: hero.id, answer: "  " }, env).field, "answer");
});

test("claim tokens: valid this hour and the next, bound to item and secret", () => {
  const token = makeClaimToken(SECRET, hero.id, NOW);
  assert.match(token, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(checkClaimToken(SECRET, hero.id, token.toLowerCase().replace(/-/g, " "), NOW), true);
  assert.equal(checkClaimToken(SECRET, hero.id, token, new Date(NOW.getTime() + 60 * 60000)), true);
  assert.equal(checkClaimToken(SECRET, hero.id, token, new Date(NOW.getTime() + 2 * 60 * 60000)), false);
  assert.equal(checkClaimToken("other", hero.id, token, NOW), false);
  assert.equal(checkClaimToken(SECRET, metro[1].id, token, NOW), false);
  assert.equal(checkClaimToken(SECRET, hero.id, "short", NOW), false);
});

test("pickup slots follow opening days; metro is closed on Sunday", () => {
  const slots = pickupSlots(metroDesk, NOW);
  assert.ok(slots.length >= 3);
  for (const s of slots) {
    assert.notEqual(new Date(`${s.id.slice(0, 10)}T12:00:00Z`).getUTCDay(), 0);
  }
  const airport = config.desks.find(d => d.id === "calder_airport");
  assert.equal(pickupSlots(airport, NOW).at(-1).id, "courier");
});

test("return request: needs token, slot and contact; idempotent; receipt has no contact", () => {
  const token = makeClaimToken(SECRET, hero.id, NOW);
  const slot = pickupSlots(metroDesk, NOW)[0].id;
  const contact = { name: "Demo Person", phone: "+1 555 0100 999", email: "demo@example.com" };
  const env = { secret: SECRET, now: NOW };
  const one = requestReturn(metro, metroDesk, { item_ref: hero.id, claim_token: token, slot, contact }, env);
  const two = requestReturn(metro, metroDesk, { item_ref: hero.id, claim_token: token, slot, contact }, env);
  assert.equal(one.ok, true);
  assert.deepEqual(one, two);
  assert.match(one.receipt.request_id, /^MET-R-[A-Z2-9]{6}$/);
  const text = JSON.stringify(one);
  for (const v of Object.values(contact)) assert.ok(!text.includes(v));
  assert.equal(requestReturn(metro, metroDesk, { item_ref: hero.id, claim_token: "AAAA-BBBB-CCCC", slot, contact }, env).field, "claim_token");
  assert.equal(requestReturn(metro, metroDesk, { item_ref: hero.id, claim_token: token, slot: "nope", contact }, env).field, "slot");
  assert.equal(requestReturn(metro, metroDesk, { item_ref: hero.id, claim_token: token, slot, contact: { ...contact, name: "A" } }, env).field, "name");
  assert.equal(requestReturn(metro, metroDesk, { item_ref: hero.id, claim_token: token, slot, contact: { ...contact, phone: "12ab" } }, env).field, "phone");
  assert.equal(requestReturn(metro, metroDesk, { item_ref: hero.id, claim_token: token, slot, contact: { ...contact, email: "nope" } }, env).field, "email");
});

test("dates are UTC days", () => {
  assert.equal(isoDay(NOW), "2026-12-11");
  assert.equal(publicView(hero, NOW).found_day, "Thu, Dec 10, 2026");
});
