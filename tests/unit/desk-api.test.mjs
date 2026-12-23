// A desk's API over HTTP: who may call it, what it answers, and what it remembers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDeskHandler } from "../../core/desk-api.js";
import { DeskStore, KEEP_SECONDS, MemoryCache } from "../../core/desk-store.js";

const SECRET = "test-secret-not-real-1234";
const CONTACT = { name: "Demo Person", phone: "+1 555 0100 999", email: "demo@example.com" };
const { desks } = JSON.parse(await readFile(new URL("../../kit/desks.config.json", import.meta.url), "utf8"));
const desk = desks.find(entry => entry.id === "calder_metro");
const inventory = JSON.parse(await readFile(new URL("../../data/inventory/calder_metro.json", import.meta.url), "utf8")).items;
const hero = inventory.find(item => item.demo === "hero");

/** A desk with its own clock and memory. copy() is another copy of its function. */
class Desk {
  constructor(secret = SECRET) {
    this.now = Date.parse("2026-12-11T10:30:00Z");
    this.secret = secret;
    this.cache = new MemoryCache(() => this.now);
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

  /** Prove and book an item, as the claim form does. */
  async claim(itemRef, answer, visitor) {
    const { claim_token, pickup_options } = await this.write({ op: "verify", item_ref: itemRef, answer }, visitor);
    return this.write({ op: "return", item_ref: itemRef, claim_token, slot: pickup_options?.[0].id, contact: CONTACT }, visitor);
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

test("an item handed in at the counter goes to one owner, and is forgotten after two hours", async () => {
  const api = new Desk();
  assert.equal((await api.read(FIND_IT)).matches.length, 0);
  const { item, question } = await api.write(HAND_IN, "clerk");
  assert.equal(question, "What is tied to it?");
  assert.deepEqual((await api.read(FIND_IT, "owner")).matches.map(match => match.item_ref), [item.item_ref]);
  assert.ok(!JSON.stringify(await api.read("op=counter")).includes('"accept"'), "the counter lists no private answer");

  // Two people prove it at the same time. The second one is refused.
  const late = await api.write({ op: "verify", item_ref: item.item_ref, answer: "paper crane" }, "late");
  assert.equal((await api.claim(item.item_ref, "an origami crane", "owner")).ok, true);
  const refused = await api.write({ op: "return", item_ref: item.item_ref, claim_token: late.claim_token, slot: late.pickup_options[0].id, contact: CONTACT }, "late");
  assert.match(refused.reason, /already booked/);
  assert.equal((await api.read(FIND_IT, "late")).matches.length, 0);

  await api.write(HAND_IN, "clerk");
  api.now += KEEP_SECONDS * 1000;
  assert.equal((await api.read(FIND_IT)).matches.length, 0);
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
