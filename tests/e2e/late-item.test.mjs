// An item that reaches a desk after the first search, and two people who want it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { claimIn, ORIGINS, Visitor } from "./harness.mjs";

test("An item handed in later turns up when the owner checks again", async t => {
  const owner = await Visitor.arrive(t, { name: "owner" });
  await owner.openLostline();
  await owner.say("I left my green umbrella in a cab to the stadium today.");
  await owner.answerCards(["allow", "allow"]);
  assert.match(await owner.lastAnswer(), /No desk on your route has it yet/);

  // The stadium's demo counter opens with the same item filled in.
  const opened = owner.context.waitForEvent("page");
  await owner.page.click('[data-host] >> css=a[href*="counter.html"]');
  const counter = await opened;
  await counter.waitForSelector("#secret option", { state: "attached" });
  assert.equal(new URL(counter.url()).origin, ORIGINS.riverside_stadium);
  assert.equal(await counter.inputValue("#category"), "umbrella");
  assert.equal(await counter.inputValue("#colour"), "green");
  await counter.selectOption("#secret", "tied crane");
  await counter.click("text=Hand it in");
  await counter.waitForSelector("#hand-in-message.ok");
  const [ref] = (await counter.innerText("#hand-in-message")).match(/STA-[A-Z2-9]{4}/);

  // A reload keeps the report, so the owner can come back another day.
  await owner.openLostline();
  assert.match(await owner.text("#report-summary"), /^Green umbrella, lost/);
  await owner.page.click("#report-actions >> text=Check again");
  await owner.answerCards(["allow", "allow"]);
  assert.match(await owner.lastAnswer(), new RegExp(`New since you last looked:[\\s\\S]*${ref}`));
  assert.match(await owner.text(`.match[data-item="${ref}"]`), /New/);

  // Someone else sees it too and opens the form, but the owner books it first.
  const other = await Visitor.arrive(t, { name: "other" });
  await other.page.goto(`${ORIGINS.riverside_stadium}/?claim=${ref}`);
  await other.page.waitForSelector("#return-answer");
  const popup = await owner.openClaimWindow(ref);
  await claimIn(popup, "an origami crane");
  assert.match(await owner.lastAnswer(), /STA-R-[A-Z0-9]{6}/);
  await other.page.fill("#return-answer", "paper crane");
  await other.page.click("text=Check my answer");
  await other.page.waitForSelector("text=No item with that reference");

  // Nothing new is said to be new twice.
  await owner.say("Anything new?");
  await owner.answerCards(["allow", "allow"]);
  assert.match(await owner.lastAnswer(), /Nothing new since you last looked/);
  assert.deepEqual([...owner.errors, ...other.errors], []);
});
