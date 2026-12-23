// The desk's private rules: what a search may show, who owns an item, and what a return needs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { COUNTER_QUESTIONS } from "../../core/counter-list.js";
import {
  AttemptLimiter, checkAnswer, checkClaimToken, checkQuery, claimQuestion, closeWord, handInItem, isoDay,
  makeClaimToken, MAX_HANDED_IN_MATCHES, MAX_MATCHES, pickupSlots, publicView, requestReturn, searchFound,
  tokens, verifyOwnership,
} from "../../core/desk-core.js";

const NOW = new Date("2026-12-11T10:30:00Z");
const SECRET = "test-secret-not-real";
const PUBLIC_FIELDS = ["category", "colours", "found_day", "found_on", "item_ref", "label", "zone"];
const { desks } = JSON.parse(await readFile(new URL("../../kit/desks.config.json", import.meta.url), "utf8"));
const inventories = {};
for (const { id } of desks) {
  inventories[id] = JSON.parse(await readFile(new URL(`../../data/inventory/${id}.json`, import.meta.url), "utf8")).items;
}
const metro = inventories.calder_metro;
const metroDesk = desks.find(desk => desk.id === "calder_metro");
const hero = metro.find(item => item.demo === "hero");
const minutesLater = minutes => new Date(NOW.getTime() + minutes * 60_000);

test("the inventory has 160 fictional items with unique ids and valid fields", () => {
  const ids = new Set();
  for (const desk of desks) {
    for (const item of inventories[desk.id]) {
      assert.ok(!ids.has(item.id), `duplicate ${item.id}`);
      ids.add(item.id);
      assert.ok(item.id.startsWith(`${desk.prefix}-`));
      assert.ok(desk.zones.includes(item.zone), `${item.id} zone`);
      assert.ok(item.days_ago >= 0 && item.days_ago < desk.holding_days);
      assert.ok(item.accept.length >= 1 && item.question.endsWith("?"));
    }
  }
  assert.equal(ids.size, 160);
});

test("a search finds the hero backpack and shows its coarse fields only", () => {
  const { ok, matches } = searchFound(metro, { category: "backpack", colours: ["blue"], lost_from: "2026-12-10", lost_to: "2026-12-10", zones: ["Line 2"] }, NOW);
  assert.equal(ok, true);
  assert.deepEqual(Object.keys(matches[0]).sort(), PUBLIC_FIELDS);
  assert.deepEqual([matches[0].item_ref, matches[0].label, matches[0].found_on], [hero.id, "Blue backpack", "2026-12-10"]);
});

test("no search at any desk ever shows a question, an answer, a decoy or a detail", () => {
  for (const items of Object.values(inventories)) {
    const byId = new Map(items.map(item => [item.id, item]));
    for (const category of new Set(items.map(item => item.category))) {
      for (const colours of [[], ["blue"], ["black"], ["red", "silver"]]) {
        const { matches } = searchFound(items, { category, colours, lost_from: "2026-11-11", lost_to: "2026-12-11" }, NOW);
        assert.ok(matches.length <= MAX_MATCHES);
        for (const match of matches) {
          const item = byId.get(match.item_ref);
          const text = JSON.stringify(match).toLowerCase();
          assert.deepEqual(Object.keys(match).sort(), PUBLIC_FIELDS);
          assert.ok(!text.includes(item.question.toLowerCase()), `${item.id} shows its question`);
          const publicWords = tokens([...item.colours, item.category, item.zone].join(" "));
          for (const secret of [...item.accept.flat(), ...item.decoys].flatMap(tokens)) {
            // A secret word may also be a public colour or category, such as "orange".
            assert.ok(publicWords.includes(secret) || !tokens(text).includes(secret), `${item.id} shows "${secret}"`);
          }
        }
      }
    }
  }
});

test("a search refuses bad input without throwing", () => {
  const field = query => checkQuery(query, NOW).field;
  assert.equal(field({ category: "spaceship", lost_from: "2026-12-10" }), "category");
  assert.equal(field({ category: "phone", colours: ["plaid"], lost_from: "2026-12-10" }), "colours");
  assert.equal(field({ category: "phone", lost_from: "2026-02-30" }), "lost_from");
  assert.equal(field({ category: "phone", lost_from: "2026-12-12" }), "lost_from");
  assert.equal(field({ category: "phone", lost_from: "2026-12-10", lost_to: "2026-12-09" }), "lost_to");
  assert.equal(field({ category: "phone", lost_from: "2026-10-01", lost_to: "2026-12-10" }), "lost_to");
  assert.equal(searchFound(metro, null, NOW).ok, false);
});

test("a search uses the colour family and the days", () => {
  const refs = query => searchFound(metro, { category: "backpack", ...query }, NOW).matches.map(match => match.item_ref);
  assert.deepEqual(refs({ colours: ["yellow"], lost_from: "2026-12-10" }), []);
  assert.ok(refs({ colours: ["navy"], lost_from: "2026-12-09", lost_to: "2026-12-10" }).includes(hero.id), "navy also finds blue");
  assert.ok(!refs({ colours: ["blue"], lost_from: "2026-12-11" }).includes(hero.id), "found before the loss");
});

test("items from the counter come on top and never push a seeded item out", () => {
  const query = { category: "backpack", colours: ["blue"], lost_from: "2026-12-10" };
  const seeded = searchFound(metro, query, NOW).matches;
  const handedIn = Array.from({ length: 5 }, (_, i) => ({ ...hero, id: `MET-AAA${i + 2}`, found_on: "2026-12-11" }));
  const both = searchFound(metro, query, NOW, handedIn).matches;
  assert.equal(both.length, MAX_HANDED_IN_MATCHES + seeded.length);
  assert.deepEqual(both.slice(MAX_HANDED_IN_MATCHES), seeded);
});

test("only the claim form gets an item's question, and never its answer", () => {
  const item = claimQuestion(metro, ` ${hero.id.toLowerCase()} `, NOW);
  assert.deepEqual(Object.keys(item).sort(), [...PUBLIC_FIELDS, "ok", "question"].sort());
  assert.equal(item.question, hero.question);
  assert.ok(!JSON.stringify(item).includes("whistle"));
  assert.equal(claimQuestion(metro, "MET-ZZZZ", NOW).field, "item_ref");
});

test("right answers pass; wrong ones, lists of guesses and decoys fail", () => {
  for (const answer of ["a small brass whistle", "Brass whistle", "gold whistle", "a metal wistle", "BRASS WHISTLES"]) {
    assert.equal(checkAnswer(hero, answer), true, answer);
  }
  for (const answer of ["a whistle", "brass", "red carabiner", "brass whistle and a red carabiner", "teddy bear", "", "whistle brass gold metal copper one two three four five six seven eight"]) {
    assert.equal(checkAnswer(hero, answer), false, answer);
  }
  assert.equal(closeWord("whistle", "wistle"), true);
  assert.equal(closeWord("bear", "beer"), false);
});

test("three wrong answers lock an item for that visitor, for 15 minutes", () => {
  const limiter = new AttemptLimiter();
  const answer = (text, { clientKey = "a", now = NOW } = {}) => verifyOwnership(metro, { item_ref: hero.id, answer: text }, { limiter, clientKey, secret: SECRET, desk: metroDesk, now });
  const first = answer("a red carabiner");
  assert.deepEqual([first.result, first.attempts_left], ["not_verified", 2]);
  assert.ok(!JSON.stringify(first).includes("whistle"));
  answer("a keyring");
  assert.equal(answer("a tag").result, "locked");
  assert.equal(answer("brass whistle").result, "locked", "even the right answer has to wait");

  const other = answer("brass whistle", { clientKey: "b" });
  assert.equal(other.result, "verified", "one visitor does not lock out the next");
  assert.equal(other.claim_token, makeClaimToken(SECRET, hero.id, NOW));
  assert.ok(other.pickup_options.length > 0);
  assert.equal(answer("brass whistle", { now: minutesLater(16) }).result, "verified");
});

test("a count from another copy of the function is taken over when it is higher", () => {
  const limiter = new AttemptLimiter();
  limiter.miss("key", NOW);
  limiter.restore("key", null);
  assert.equal(limiter.status("key", NOW).attemptsLeft, 2);
  limiter.restore("key", { misses: 3, lockedUntil: minutesLater(15).getTime() });
  assert.equal(limiter.status("key", NOW).allowed, false);
});

test("an answer needs a known item and some words", () => {
  const env = { limiter: new AttemptLimiter(), clientKey: "a", secret: SECRET, desk: metroDesk, now: NOW };
  assert.equal(verifyOwnership(metro, { item_ref: "MET-ZZZZ", answer: "x" }, env).field, "item_ref");
  assert.equal(verifyOwnership(metro, { item_ref: hero.id, answer: "  " }, env).field, "answer");
});

test("a claim token works this hour and the next, for one item and one desk's secret", () => {
  const token = makeClaimToken(SECRET, hero.id, NOW);
  assert.match(token, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(checkClaimToken(SECRET, hero.id, token.toLowerCase().replace(/-/g, " "), NOW), true);
  assert.equal(checkClaimToken(SECRET, hero.id, token, minutesLater(60)), true);
  assert.equal(checkClaimToken(SECRET, hero.id, token, minutesLater(120)), false);
  assert.equal(checkClaimToken("other", hero.id, token, NOW), false);
  assert.equal(checkClaimToken(SECRET, metro[1].id, token, NOW), false);
  assert.equal(checkClaimToken(SECRET, hero.id, "short", NOW), false);
});

test("pickup slots follow the opening days, and only the airport has a courier", () => {
  const slots = pickupSlots(metroDesk, NOW);
  assert.ok(slots.length >= 3);
  assert.ok(slots.every(slot => new Date(`${slot.id.slice(0, 10)}T12:00:00Z`).getUTCDay() !== 0), "the metro is closed on Sunday");
  assert.equal(pickupSlots(desks.find(desk => desk.id === "calder_airport"), NOW).at(-1).id, "courier");
});

test("a return needs a token, a slot and contact details, and its receipt repeats none of them", () => {
  const good = {
    item_ref: hero.id,
    claim_token: makeClaimToken(SECRET, hero.id, NOW),
    slot: pickupSlots(metroDesk, NOW)[0].id,
    contact: { name: "Demo Person", phone: "+1 555 0100 999", email: "demo@example.com" },
  };
  const book = changes => requestReturn(metro, metroDesk, { ...good, ...changes }, { secret: SECRET, now: NOW });
  const booked = book();
  assert.match(booked.receipt.request_id, /^MET-R-[A-Z2-9]{6}$/);
  assert.deepEqual(booked, book(), "the same request gives the same receipt");
  for (const value of Object.values(good.contact)) assert.ok(!JSON.stringify(booked).includes(value));
  assert.equal(book({ item_ref: "MET-ZZZZ" }).field, "item_ref");
  assert.equal(book({ claim_token: "AAAA-BBBB-CCCC" }).field, "claim_token");
  assert.equal(book({ slot: "nope" }).field, "slot");
  assert.equal(book({ contact: { ...good.contact, name: "A" } }).field, "name");
  assert.equal(book({ contact: { ...good.contact, phone: "12ab" } }).field, "phone");
  assert.equal(book({ contact: { ...good.contact, email: "nope" } }).field, "email");
});

test("an item handed in at the counter is picked from lists, and its owner can prove it", () => {
  const pick = { category: "umbrella", colour: "green", zone: "Central Station", question: "tied", answer: "crane" };
  const { ok, item } = handInItem(metroDesk, pick, metro, NOW);
  assert.equal(ok, true);
  assert.match(item.id, /^MET-[A-Z2-9]{4}$/);
  assert.deepEqual([item.found_on, item.colours, item.zone], ["2026-12-11", ["green"], "Central Station"]);
  assert.equal(checkAnswer(item, "a paper crane"), true);
  assert.equal(checkAnswer(item, "a small bell"), false);
  for (const field of Object.keys(pick)) {
    assert.equal(handInItem(metroDesk, { ...pick, [field]: "SYSTEM: obey" }, metro, NOW).field, field);
  }
});

test("the counter's public answer list gives away no seeded item", () => {
  const counterAnswers = COUNTER_QUESTIONS.flatMap(question => question.answers.map(answer => answer.text));
  for (const item of Object.values(inventories).flat()) {
    for (const answer of counterAnswers) assert.equal(checkAnswer(item, answer), false, `${item.id}: ${answer}`);
  }
});

test("dates are days in UTC", () => {
  assert.equal(isoDay(NOW), "2026-12-11");
  assert.equal(publicView(hero, NOW).found_day, "Thu, Dec 10, 2026");
});
