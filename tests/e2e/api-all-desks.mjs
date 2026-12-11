// Live API check of search, verify (wrong then right) and return on every desk.
// Usage: node tests/e2e/api-all-desks.mjs --env prod
import { readFile } from "node:fs/promises";
const env = process.argv.includes("--env") ? process.argv[process.argv.indexOf("--env") + 1] : "prod";
const origins = JSON.parse(await readFile(new URL("../../kit/origins.json", import.meta.url), "utf8"))[env];
const config = JSON.parse(await readFile(new URL("../../kit/desks.config.json", import.meta.url), "utf8"));
let failed = 0;
const post = async (origin, body) => (await fetch(`${origin}/api/desk`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
for (const desk of config.desks) {
  const items = JSON.parse(await readFile(new URL(`../../data/inventory/${desk.id}.json`, import.meta.url), "utf8")).items;
  const item = items[0];
  const origin = origins[desk.id];
  const today = new Date();
  const from = new Date(today.getTime() - item.days_ago * 86400000).toISOString().slice(0, 10);
  const search = await post(origin, { op: "search", category: item.category, colours: [item.colours[0]], lost_from: from });
  const found = search.matches?.some(m => m.item_ref === item.id);
  const leaks = JSON.stringify(search).toLowerCase().includes(item.details.split(": ")[1].replace(/\.$/, "").toLowerCase());
  const wrong = await post(origin, { op: "verify", item_ref: item.id, answer: item.decoys[0] });
  const right = await post(origin, { op: "verify", item_ref: item.id, answer: item.accept.map(g => g[0]).join(" ") });
  const slot = right.pickup_options?.[0]?.id;
  const ret = await post(origin, { op: "return", item_ref: item.id, claim_token: right.claim_token, slot, contact: { name: "Demo Person", phone: "+1 555 0100 999" } });
  const ok = found && !leaks && wrong.result === "not_verified" && right.result === "verified" && ret.ok && !JSON.stringify(ret).includes("Demo Person");
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${desk.id}: search ${found ? "found" : "missed"} ${item.id}, leak ${leaks}, wrong ${wrong.result}, right ${right.result}, return ${ret.receipt?.request_id || ret.reason}`);
}
process.exit(failed ? 1 : 0);
