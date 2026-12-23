// A desk's API over HTTP: who may call it, what it answers, and what it remembers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDeskHandler, NEW_ITEM_MS } from "../../core/desk-api.js";
import { DeskStore, KEEP_SECONDS } from "../../core/desk-store.js";
import { MemoryCache } from "../../core/shared-cache.js";

const SECRET = "test-secret-not-real-1234";
const CONTACT = { name: "Demo Person", phone: "+1 555 0100 999", email: "demo@example.com" };
const { desks } = JSON.parse(await readFile(new URL("../../kit/desks.config.json", import.meta.url), "utf8"));
const desk = desks.find(entry => entry.id === "calder_metro");
const inventory = JSON.parse(await readFile(new URL("../../data/inventory/calder_metro.json", import.meta.url), "utf8")).items;
const hero = inventory.find(item => item.demo === "hero");

/** A desk with its own clock and memory. copy() is another copy of its function. */
class Desk {
  constructor(secret = SECRET, Cache = MemoryCache) {
    this.now = Date.parse("2026-12-11T10:30:00Z");
    this.secret = secret;
    this.cache = new Cache(() => this.now);
    this.staff = [];
    this.handler = this.copy();
  }

  copy() {
    return createDeskHandler({ desk, inventory, getSecret: () => this.secret, store: new DeskStore(this.cache), clock: () => new Date(this.now), onBooked: booking => this.staff.push(booking) });
  }

  send(request, handler = this.handler) {
    return handler(request);
  }

  async read(query, visitor = "a") {
    return (await this.send(get(query, { "x-real-ip": visitor }))).json();
  }

  async write(body, visitor = "a", handler = this.handler) {
    return (await this.send(post(body, { "x-real-ip": visitor }), handler)).json();
  }

  /** Prove and book an item, as the claim form does. pickup: which of the times to choose. */
  async claim(itemRef, answer, visitor, pickup = 0) {
    const { claim_token, pickup_options } = await this.write({ op: "verify", item_ref: itemRef, answer }, visitor);
    return this.write({ op: "return", item_ref: itemRef, claim_token, slot: pickup_options?.[pickup].id, contact: CONTACT }, visitor);
  }
}

const URL_BASE = "https://desk.example/api/desk";
const get = (query, headers = {}) => new Request(`${URL_BASE}?${query}`, { headers });
const post = (body, headers = {}) => new Request(URL_BASE, {
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const SEARCH = "op=search&category=backpack&colours=blue&lost_from=2026-12-10";
const HAND_IN = { op: "hand_in", category: "umbrella", colour: "green", zone: "Central Station", question: "tied", answer: "crane" };
const FIND_IT = "op=search&category=umbrella&colours=green&lost_from=2026-12-11";

test("a search returns coarse matches and no CORS header", async () => {
  const response = await new Desk().send(get(SEARCH));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  const body = await response.json();
  assert.equal(body.matches[0].item_ref, hero.id);
  assert.ok(!/whistle|zip/.test(JSON.stringify(body)), "neither the answer nor the question");
});

test("the API refuses other sites, other methods, other formats, bad JSON and unknown operations", async () => {
  const api = new Desk();
  const status = async request => (await api.send(request)).status;
  assert.equal(await status(get(SEARCH, { "sec-fetch-site": "cross-site" })), 403);
  assert.equal(await status(post({ op: "verify" }, { "sec-fetch-site": "cross-site" })), 403);
  assert.equal(await status(new Request(URL_BASE, { method: "PUT" })), 405);
  assert.equal(await status(post({ op: "verify" }, { "content-type": "text/plain" })), 415);
  assert.equal(await status(post({ op: "verify", pad: "x".repeat(5000) })), 413);
  assert.equal(await status(post("{nope")), 400);
  assert.equal(await status(post("[1]")), 400);
  assert.equal((await api.write({ op: "search" })).field, "op");
  assert.equal((await api.read("op=verify")).field, "op");
});

test("without a server secret nothing can be proved, booked or handed in", async () => {
  const api = new Desk("");
  for (const op of ["verify", "return", "hand_in"]) assert.equal((await api.send(post({ op }))).status, 503);
  assert.equal((await api.read(SEARCH)).ok, true);
});

test("an owner proves and books a return, and the desk keeps no contact details", async () => {
  const api = new Desk();
  const booked = await api.claim(hero.id, "a small brass whistle", "a");
  assert.match(booked.receipt.request_id, /^MET-R-/);
  const kept = JSON.stringify([booked, ...api.cache.entries.values()]);
  for (const value of [...Object.values(CONTACT), "whistle"]) assert.ok(!kept.includes(value), value);
  assert.deepEqual(api.staff, [{ receipt: booked.receipt, contact: CONTACT }]);

  const again = await api.claim(hero.id, "a small brass whistle", "a");
  assert.deepEqual([again.already_booked, again.receipt, api.staff.length], [true, booked.receipt, 1]);
  assert.equal((await api.claim(hero.id, "a small brass whistle", "b")).ok, true, "the next visitor of the demo can try it too");
  assert.equal((await api.read("op=counter", "a")).your_returns.length, 1);
  assert.equal((await api.read("op=counter", "c")).your_returns.length, 0);
});

test("an owner who books again with another pickup time moves the booking", async () => {
  const api = new Desk();
  const first = await api.claim(hero.id, "a small brass whistle", "a");
  await api.claim(hero.id, "a small brass whistle", "b");
  const moved = await api.claim(hero.id, "a small brass whistle", "a", 1);
  assert.equal(moved.receipt.request_id, first.receipt.request_id, "the request number stays");
  assert.notEqual(moved.receipt.pickup, first.receipt.pickup);
  assert.deepEqual((await api.read("op=counter", "a")).your_returns, [moved.receipt]);
  assert.deepEqual((await api.read("op=counter", "b")).your_returns.map(entry => entry.pickup), [first.receipt.pickup], "another visitor's booking stays as it was");
  assert.deepEqual(api.staff.at(-1).receipt, moved.receipt, "the desk's staff hear of the new time");
});

test("wrong answers count per visitor, across every copy of the function", async () => {
  const api = new Desk();
  const guess = (answer, visitor) => api.write({ op: "verify", item_ref: hero.id, answer }, visitor, api.copy());
  for (const left of [2, 1]) assert.equal((await guess("red carabiner", "a")).attempts_left, left);
  assert.equal((await guess("red carabiner", "a")).result, "locked");
  assert.equal((await guess("brass whistle", "a")).result, "locked");
  assert.equal((await guess("brass whistle", "b")).result, "verified");
  api.now += 16 * 60_000;
  assert.equal((await guess("brass whistle", "a")).result, "verified");
});

/** A cache as slow as a real one, so that requests sent together overlap. */
class SlowCache extends MemoryCache {
  async get(key) {
    await new Promise(resolve => setTimeout(resolve, 2));
    return super.get(key);
  }

  async set(...args) {
    await new Promise(resolve => setTimeout(resolve, 2));
    return super.set(...args);
  }
}

test("guesses sent at the same time still get three tries", async () => {
  const api = new Desk(SECRET, SlowCache);
  const guesses = ["red ribbon", "keyring", "bear", "bell", "carabiner", "brass whistle"];
  const answers = await Promise.all(guesses.map(answer => api.write({ op: "verify", item_ref: hero.id, answer })));
  assert.deepEqual(answers.map(({ result }) => result), ["not_verified", "not_verified", "locked", "locked", "locked", "locked"]);
  assert.ok(answers.every(answer => !answer.claim_token));
});

test("returns and hand-ins sent at the same time all count, and one item goes to one owner", async () => {
  const api = new Desk(SECRET, SlowCache);
  const handedIn = await Promise.all(["a", "b", "c"].map(clerk => api.write(HAND_IN, clerk)));
  assert.equal((await api.read("op=counter")).handed_in.length, 3);

  const [{ item }] = handedIn;
  const claims = await Promise.all(["one", "two"].map(owner => api.claim(item.item_ref, "an origami crane", owner)));
  assert.deepEqual(claims.map(({ ok }) => ok).sort(), [false, true]);
  assert.equal(api.staff.length, 1);
  assert.equal((await api.read("op=counter")).handed_in.length, 2);
});

test("an item handed in at the counter goes to one owner", async () => {
  const api = new Desk();
  assert.equal((await api.read(FIND_IT)).matches.length, 0);
  const { item, question } = await api.write(HAND_IN, "clerk");
  assert.equal(question, "What is tied to it?");
  assert.deepEqual((await api.read(FIND_IT, "owner")).matches.map(match => match.item_ref), [item.item_ref]);
  assert.ok(!JSON.stringify(await api.read("op=counter")).includes('"accept"'), "the counter lists no private answer");

  // Two people prove it at the same time. The second one is refused.
  const late = await api.write({ op: "verify", item_ref: item.item_ref, answer: "paper crane" }, "late");
  const { receipt } = await api.claim(item.item_ref, "an origami crane", "owner");
  assert.ok(receipt.pickup.endsWith(`at the counter, ${desk.location}`), receipt.pickup);
  const refused = await api.write({ op: "return", item_ref: item.item_ref, claim_token: late.claim_token, slot: late.pickup_options[0].id, contact: CONTACT }, "late");
  assert.match(refused.reason, /already booked/);
  assert.equal((await api.read(FIND_IT, "late")).matches.length, 0);
});

test("the next visitor finds the demo as it was made", async () => {
  const api = new Desk();
  await api.write(HAND_IN, "clerk");
  const found = async visitor => (await api.read(FIND_IT, visitor)).matches.length;
  assert.deepEqual([await found("clerk"), await found("next")], [1, 1]);
  api.now += NEW_ITEM_MS;
  assert.deepEqual([await found("clerk"), await found("next")], [1, 0]);
  assert.equal((await api.read("op=counter", "next")).handed_in.length, 0);
  api.now += KEEP_SECONDS * 1000 - NEW_ITEM_MS;
  assert.deepEqual([await found("clerk"), await found("next")], [0, 0]);
});

test("one visitor can hand in six items and no more", async () => {
  const api = new Desk();
  for (let i = 0; i < 6; i++) assert.equal((await api.write(HAND_IN, "a")).ok, true);
  assert.match((await api.write(HAND_IN, "a")).reason, /six|6/);
  assert.equal((await api.write(HAND_IN, "b")).ok, true);
});

test("info gives the desk's public facts", async () => {
  const body = await new Desk().read("op=info");
  assert.deepEqual([body.desk, body.today], [desk.name, "2026-12-11"]);
});
