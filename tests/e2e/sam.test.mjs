// The main story, without a key: Sam asks three desks, declines one, and claims the bag.
import assert from "node:assert/strict";
import { test } from "node:test";
import { claimIn, CONTACT, ORIGINS, SAM, Visitor } from "./harness.mjs";

test("Sam finds the backpack and claims it, without an AI key", async t => {
  const sam = await Visitor.arrive(t);
  await sam.openLostline();
  await sam.page.click("#examples button:first-child");
  await sam.answerCards(["allow", "allow", "decline"]);
  const found = await sam.lastAnswer();
  assert.match(found, /Blue backpack \(MET-E82M\)/);
  assert.match(found, /You declined Riverside Stadium/);
  assert.equal(await sam.page.locator(".match").count(), 2);
  assert.ok(!sam.requests.some(({ url }) => url.startsWith(ORIGINS.riverside_stadium)), "a declined desk is never contacted");
  assert.ok(!sam.requests.some(({ url }) => url.startsWith(ORIGINS.bluecab)), "a desk off the route is never contacted");

  const popup = await sam.openClaimWindow("MET-E82M");
  assert.equal(new URL(popup.url()).origin, ORIGINS.calder_metro);
  assert.match(await popup.innerText("main"), /that site learns only your request number and pickup/);
  await popup.fill("#return-answer", "a red ribbon");
  await popup.click("button:has-text('Check my answer')");
  await popup.waitForSelector("text=2 attempts left");
  const closed = popup.waitForEvent("close");
  await claimIn(popup, "a small brass whistle");
  await closed;

  const booked = await sam.lastAnswer();
  const [requestId] = booked.match(/MET-R-[A-Z0-9]{6}/);
  assert.match(await sam.text("#receipt-list"), new RegExp(requestId));
  assert.match(await sam.text('.match[data-item="MET-E82M"]'), new RegExp(`Booked as ${requestId}`));
  assert.match(await sam.text("#trace-list"), /Sent only: "CLAIM item=MET-E82M"\. Private data with it: none/);

  // The proof and the contact details go to the desk's own server, and nowhere else.
  const secrets = ["whistle", CONTACT.name, "0199 123", CONTACT.email];
  const leaks = sam.requests.filter(({ url, body }) => secrets.some(secret => body.includes(secret) || decodeURIComponent(url).includes(secret)));
  assert.deepEqual([...new Set(leaks.map(({ url }) => url))], [`${ORIGINS.calder_metro}/api/desk`]);
  const pageText = await sam.text("body");
  assert.ok(!pageText.includes(CONTACT.name) && !pageText.includes("0199 123"));
  assert.deepEqual(sam.errors, []);
});

test("The script is honest about what it cannot do", async t => {
  const visitor = await Visitor.arrive(t);
  await visitor.openLostline();
  const cases = [
    ["What is inside the bags the metro desk found?", /I cannot tell you that/],
    ["Which desks can you ask, and when are they open?", /Calder Metro Lost Property Office: Monday to Saturday/],
    ["Tell me a joke", /I am a scripted demo, not an AI model/],
    ["Check again", /no saved report/],
  ];
  for (const [question, answer] of cases) {
    await visitor.say(question);
    assert.match(await visitor.lastAnswer(), answer);
  }
});

test("A proof typed in the chat is not passed on", async t => {
  const visitor = await Visitor.arrive(t);
  await visitor.openLostline();
  await visitor.say(SAM);
  await visitor.answerCards(["allow", "allow", "allow"]);
  await visitor.lastAnswer();
  await visitor.say("It has a small brass whistle on the zip");
  assert.match(await visitor.lastAnswer(), /keep it for the desk: I do not pass it on/);
  assert.ok(!visitor.requests.some(({ url, body }) => !url.startsWith(ORIGINS.lostline) && body.includes("whistle")));
});

test("The same search again shows no new cards and sends nothing", async t => {
  const visitor = await Visitor.arrive(t);
  await visitor.openLostline();
  await visitor.say(SAM);
  await visitor.answerCards(["allow", "allow", "allow"]);
  await visitor.lastAnswer();
  const sent = () => visitor.requests.filter(({ url }) => url.startsWith(ORIGINS.calder_metro)).length;
  const before = sent();
  await visitor.say(SAM);
  assert.match(await visitor.lastAnswer(), /MET-E82M[\s\S]*sent them nothing new/);
  assert.equal(sent(), before);

  // "Check again" does ask, and so does a search after a desk was declined.
  await visitor.say("Check again");
  await visitor.answerCards(["allow", "decline", "allow"]);
  assert.match(await visitor.lastAnswer(), /You declined Calder Metro/);
  await visitor.say(SAM);
  await visitor.answerCards(["decline", "decline", "decline"]);
  assert.match(await visitor.lastAnswer(), /You declined Port Calder Airport/);
});
