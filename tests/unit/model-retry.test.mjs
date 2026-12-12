import test from "node:test";
import assert from "node:assert/strict";
import { installModelRetry, retryDelayMs } from "../../kit/lostline-template/public/js/model-retry.js";

const reply = (status, headers = {}) => new Response(status === 200 ? "ok" : "busy", { status, headers });

test("retry delay follows Retry-After, else backs off", () => {
  assert.equal(retryDelayMs(reply(429, { "Retry-After": "3" }), 1), 3000);
  assert.equal(retryDelayMs(reply(429), 1, { baseMs: 10, maxMs: 1000 }), 10);
  assert.equal(retryDelayMs(reply(429), 3, { baseMs: 10, maxMs: 1000 }), 40);
  assert.equal(retryDelayMs(reply(429, { "Retry-After": "999" }), 1), 30000);
});

test("a model call is retried on 429 and 5xx, other calls are not", async () => {
  const seen = [];
  const plan = [429, 503, 200];
  const target = { fetch: async url => { seen.push(url); return reply(url.endsWith("/chat/completions") ? plan.shift() : 429, { "Retry-After": "0" }); } };
  const statuses = [];
  installModelRetry(target, s => statuses.push(s), { attempts: 4, baseMs: 1, maxMs: 5 });
  const ok = await target.fetch("https://r.example/v1/chat/completions", { method: "POST", body: "{}" });
  assert.equal(ok.status, 200);
  assert.equal(seen.length, 3);
  assert.match(statuses[0], /rate limiting/);
  assert.equal(statuses.at(-1), null);
  const other = await target.fetch("https://r.example/v1/models");
  assert.equal(other.status, 429);
  assert.equal(seen.length, 4);
});

test("retries stop after the set number of attempts", async () => {
  let calls = 0;
  const target = { fetch: async () => { calls += 1; return reply(429, { "Retry-After": "0" }); } };
  installModelRetry(target, () => {}, { attempts: 3, baseMs: 1, maxMs: 5 });
  const last = await target.fetch("https://r.example/v1/chat/completions", { method: "POST", body: "{}" });
  assert.equal(last.status, 429);
  assert.equal(calls, 3);
});
