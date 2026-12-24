// The scripted demo model, with the instructions the kit really writes for each agent.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { reply } from "../../core/demo-model.js";
import { deskHocon } from "../../kit/make-desk.mjs";
import { deskEntries, lostlineHocon } from "../../kit/make-lostline.mjs";

const json = async file => JSON.parse(await readFile(new URL(`../../kit/${file}`, import.meta.url), "utf8"));
const config = await json("desks.config.json");
const { local: origins } = await json("origins.json");
const instructions = (hocon, name) => hocon.split('"instructions": """')[1].split('"""')[0].replace("{site_name}", name);
const LOSTLINE = instructions(await lostlineHocon(deskEntries(config, origins)), "Lostline");
const METRO = instructions(deskHocon(config.desks[1]), "Calder Metro Lost Property Office");

/** The model's next reply after some messages: [role, content] pairs, or a tool call and its result. */
function next(system, ...messages) {
  return reply({ messages: [{ role: "system", content: system }, ...messages.flatMap(message => (Array.isArray(message)
    ? [{ role: message[0], content: message[1] }]
    : [{ role: "assistant", tool_calls: [{ id: "call_1", function: { name: message.ran } }, { id: "call_2", function: { name: "another" } }] }, { role: "tool", tool_call_id: "call_1", content: JSON.stringify(message.gave) }, { role: "tool", tool_call_id: "call_2", content: "{}" }]))] });
}
const found = { ok: true, new_items: ["MET-E82M"], answers: [
  { desk: "Calder Metro", status: "answered", matches: [{ item_ref: "MET-E82M", label: "Blue backpack", found_day: "Thu, Dec 10, 2026", zone: "Line 2 trains" }] },
  { desk: "Blue Cab", status: "visitor_said_no" },
] };

test("a description becomes one search, with the visitor's words unchanged", () => {
  const words = "I lost my blue backpack yesterday on the metro";
  assert.deepEqual(next(LOSTLINE, ["user", words]).toolCalls, [{ name: "website_search_desks", arguments: { category: "backpack", colours: ["blue"], owner_words: words } }]);
  const { content } = next(LOSTLINE, ["user", words], { ran: "website_search_desks", gave: { status: "succeeded", result: found } });
  assert.match(content, /\*\*Blue backpack\*\* \(MET-E82M\)/);
  assert.match(content, /You declined Blue Cab/);
});

test("a claim goes to the desk the reference belongs to, and says nothing else", () => {
  assert.deepEqual(next(LOSTLINE, ["user", "Claim MET-E82M"]).toolCalls, [{ name: "calder_metro_desk", arguments: { request: "CLAIM item=MET-E82M" } }]);
  const listed = ["assistant", "Blue backpack (MET-E82M), Blue backpack (STA-UGXC)"];
  assert.equal(next(LOSTLINE, listed, ["user", "The Calder Metro one is mine"]).toolCalls[0].name, "calder_metro_desk");
  assert.match(next(LOSTLINE, listed, ["user", "Yes, that one is mine"]).content, /^Which one\?/);
  assert.equal(next(LOSTLINE, ["user", "Claim XXX-E82M"]).toolCalls, undefined, "no desk has that prefix");
  assert.match(next(LOSTLINE, ["user", "hello"]).content, /I am a scripted demo, not an AI model/);
});

test("a claim that the page stopped is explained in the visitor's words", () => {
  const stopped = "Error from tool 'calder_metro_desk': Nothing was sent. The visitor has not picked MET-E82M. Call website_search_desks. Then list the matches and ask which one is theirs.";
  const { content } = next(LOSTLINE, ["user", "Claim MET-E82M"], { ran: "calder_metro_desk", gave: stopped });
  assert.match(content, /^I am not sure which item you mean, so I sent nothing/);
  assert.doesNotMatch(content, /website_|MET-/);
});

test("only new items are called new", () => {
  const again = result => next(LOSTLINE, ["user", "check again"], { ran: "website_check_again", gave: { status: "succeeded", result } }).content;
  assert.match(again(found), /^New since you last looked:/);
  assert.match(again({ ...found, new_items: [] }), /^Nothing new since you last looked/);
});

test("a desk's agent turns the two commands into its own actions", () => {
  assert.deepEqual(next(METRO, ["user", "SEARCH category=water bottle colours=blue,navy from=2026-12-10 to=2026-12-11 zones=Line 2 trains,Central Station"]).toolCalls[0], {
    name: "website_search_found",
    arguments: { category: "water bottle", colours: ["blue", "navy"], lost_from: "2026-12-10", lost_to: "2026-12-11", zones: ["Line 2 trains", "Central Station"] },
  });
  assert.deepEqual(next(METRO, ["user", "CLAIM item=MET-E82M"]).toolCalls[0], { name: "website_claim_item", arguments: { item_ref: "MET-E82M" } });
  const outcome = gave => next(METRO, ["user", "CLAIM item=MET-E82M"], { ran: "website_claim_item", gave }).content;
  assert.match(outcome({ status: "succeeded", result: { ok: true, request_id: "MET-R-ABC234", pickup: "Mon, 09:00", bring: "Bring photo ID." } }), /MET-R-ABC234/);
  assert.match(outcome({ status: "unknown", error: "timeout" }), /I do not know whether the return was booked/);
});
