import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createDeskHandler } from "../../core/desk-api.js";
import { makeClaimToken } from "../../core/desk-core.js";

const NOW = new Date("2026-12-11T10:30:00Z");
const SECRET = "test-secret-not-real-1234";
const config = JSON.parse(await readFile(new URL("../../kit/desks.config.json", import.meta.url), "utf8"));
const desk = config.desks.find(d => d.id === "calder_metro");
const inventory = JSON.parse(await readFile(new URL("../../data/inventory/calder_metro.json", import.meta.url), "utf8")).items;
const hero = inventory.find(i => i.demo === "hero");

function handler(secret = SECRET) {
  return createDeskHandler({ desk, inventory, getSecret: () => secret, clock: () => NOW });
}

function post(body, headers = {}) {
  return new Request("https://desk.example/api/desk", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "203.0.113.5", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("search over HTTP returns coarse matches and no CORS header", async () => {
  const res = await handler()(post({ op: "search", category: "backpack", colours: ["blue"], lost_from: "2026-12-10" }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  const body = await res.json();
  assert.equal(body.matches[0].item_ref, hero.id);
  assert.ok(!JSON.stringify(body).includes("whistle"));
});

test("the API refuses GET, non-JSON, cross-site browsers, bad JSON, big bodies and unknown ops", async () => {
  const h = handler();
  assert.equal((await h(new Request("https://desk.example/api/desk"))).status, 405);
  assert.equal((await h(post({ op: "search" }, { "content-type": "text/plain" }))).status, 415);
  assert.equal((await h(post({ op: "search" }, { "sec-fetch-site": "cross-site" }))).status, 403);
  assert.equal((await h(post("{nope"))).status, 400);
  assert.equal((await h(post("[1]"))).status, 400);
  assert.equal((await h(post({ op: "search", pad: "x".repeat(5000) }))).status, 413);
  assert.equal((await (await h(post({ op: "explode" }))).json()).field, "op");
});

test("without a server secret the desk fails closed", async () => {
  const res = await handler("")(post({ op: "verify", item_ref: hero.id, answer: "brass whistle" }));
  assert.equal(res.status, 503);
});

test("verify, check_return and return work end to end over HTTP", async () => {
  const h = handler();
  const verified = await (await h(post({ op: "verify", item_ref: hero.id, answer: "a small brass whistle" }))).json();
  assert.equal(verified.result, "verified");
  assert.equal(verified.claim_token, makeClaimToken(SECRET, hero.id, NOW));
  const check = await (await h(post({ op: "check_return", item_ref: hero.id, claim_token: verified.claim_token }))).json();
  assert.equal(check.ok, true);
  assert.equal(check.label, "Blue backpack");
  const slot = check.pickup_options[0].id;
  const contact = { name: "Demo Person", phone: "+1 555 0100 999", email: "demo@example.com" };
  const done = await (await h(post({ op: "return", item_ref: hero.id, claim_token: verified.claim_token, slot, contact }))).json();
  assert.equal(done.ok, true);
  assert.match(done.receipt.request_id, /^MET-R-/);
  assert.ok(!JSON.stringify(done).includes("Demo Person"));
  const badToken = await (await h(post({ op: "check_return", item_ref: hero.id, claim_token: "AAAA-AAAA-AAAA" }))).json();
  assert.equal(badToken.field, "claim_token");
});

test("the attempt limit is per caller address", async () => {
  const h = handler();
  for (let i = 0; i < 3; i++) {
    await h(post({ op: "verify", item_ref: hero.id, answer: "red carabiner" }, { "x-real-ip": "198.51.100.7" }));
  }
  const locked = await (await h(post({ op: "verify", item_ref: hero.id, answer: "brass whistle" }, { "x-real-ip": "198.51.100.7" }))).json();
  assert.equal(locked.result, "locked");
  const other = await (await h(post({ op: "verify", item_ref: hero.id, answer: "brass whistle" }, { "x-real-ip": "198.51.100.8" }))).json();
  assert.equal(other.result, "verified");
});

test("info returns the desk's public facts", async () => {
  const body = await (await handler()(post({ op: "info" }))).json();
  assert.equal(body.desk, desk.name);
  assert.equal(body.today, "2026-12-11");
});
