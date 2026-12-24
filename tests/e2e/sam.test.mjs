// The main story, without a key: Sam asks three desks, declines one, and claims the bag.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MODEL } from "../../core/claude-chat.js";
import { DEMO_MODEL } from "../../core/demo-model.js";
import { answerWithScript, claimIn, CONTACT, ORIGINS, SAM, Visitor } from "./harness.mjs";

describe("Sam's search", { concurrency: true }, () => {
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
    assert.match(booked, /^Your return is booked at Calder Metro.* at the counter, Central Station, .* Bring photo ID/);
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

  test("The page says whether an AI model answers or the script", async t => {
    let writer = MODEL;
    const visitor = await Visitor.arrive(t, { prepare: context => answerWithScript(context, undefined, () => writer) });
    await visitor.openLostline();
    assert.match(await visitor.text("#assistant-status"), /^Ready\. An AI model answers here, Claude Haiku 5\.5, and this site pays for it\./);
    assert.match(await visitor.page.locator("#ns-in-use").textContent(), /paid for by this site/);
    await visitor.say(SAM);
    assert.doesNotMatch(await visitor.text(".ns-consent"), /token|\$/, "a card names no price, because the visitor pays nothing");
    await visitor.answerCards(["decline", "allow", "decline"]);
    await visitor.lastAnswer();
    assert.equal(await visitor.text("#model-route"), "this site, then Anthropic");
    assert.match(await visitor.text("#trace-list"), /Its model calls go to this site, then Anthropic, and never to the desk\./);

    // In the middle of the visit the model gives no reply, and then the day's budget is used up.
    for (const [name, route] of [[`${DEMO_MODEL}, after ${MODEL}`, "this site, then Anthropic"], [DEMO_MODEL, "this site's script"]]) {
      writer = name;
      await visitor.say("Which desks can you ask, and when are they open?");
      await visitor.lastAnswer();
      assert.match(await visitor.text("#assistant-status"), /^Ready\. A script answers for now, not the AI model/);
      assert.equal(await visitor.page.locator("#ns-in-use").textContent(), "In use: a script, no AI model");
      assert.equal(await visitor.page.locator(".ns-llmbadge").isVisible(), false, "a reply by the script is not an error");
      assert.equal(await visitor.text("#model-route"), route);
    }
    const cards = visitor.requests.at(-1).body.match(/card_for_this_report[^a-z]+[a-z_]+/g).map(card => card.replace(/.*[^a-z_]/, ""));
    assert.deepEqual(cards, ["visitor_said_no", "visitor_said_yes", "visitor_said_no", "not_shown"], "the model can read who was asked");
  });

  test("Without its own limits around it, the chat does not run", async t => {
    const broken = "export class DeskCalls { constructor() { throw new Error(\"Injected by the test\"); } }";
    const visitor = await Visitor.arrive(t, { prepare: context => context.route("**/js/desk-calls.js", route => route.fulfill({ contentType: "text/javascript", body: broken })) });
    await visitor.page.goto(`${ORIGINS.lostline}/`);
    await visitor.page.waitForSelector("text=The assistant could not load");
    assert.equal(await visitor.page.locator("#ns-input").count(), 0);
  });

  test("The assistant runs, with its limits, when the site cannot say who answers", async t => {
    const visitor = await Visitor.arrive(t, { prepare: context => context.route("**/api/ai/v1/models", route => route.abort()) });
    await visitor.openLostline();
    assert.match(await visitor.text("#assistant-status"), /^Ready\. A script answers for now/);
    await visitor.say(SAM);
    await visitor.answerCards(["decline", "allow", "decline"]);
    assert.match(await visitor.lastAnswer(), /You declined Riverside Stadium/);
  });

  test("A double click on one card does not answer the next one", async t => {
    const visitor = await Visitor.arrive(t);
    const { page } = visitor;
    await visitor.openLostline();
    await visitor.say(SAM);
    const { x, y, width, height } = await page.locator(".ns-consent [data-d=allow]").boundingBox();
    for (let click = 0; click < 2; click++) {
      await page.mouse.click(x + width / 2, y + height / 2);
      await page.waitForTimeout(180);
    }
    await page.waitForSelector(".ns-consent [data-d=allow]");
    await page.waitForSelector('#count-contacted:text-is("1")');
    assert.equal(await page.locator(".ns-consent-done").count(), 1);
  });

  test("The form asks for a desk and a day that has come", async t => {
    const visitor = await Visitor.arrive(t);
    const { page } = visitor;
    await visitor.openLostline();
    await page.click("text=Use a form instead");
    await page.selectOption("#category", "umbrella");
    for (const box of await page.locator("#route-options input").all()) await box.uncheck();
    await page.click("text=Ask these desks");
    assert.equal(await page.locator("#route-options input").first().evaluate(box => box.validationMessage), "Tick at least one desk.");
    await page.check("#route-metro");
    await page.fill("#lost_from", "2099-01-01");
    await page.click("text=Ask these desks");
    assert.equal(await page.locator("#ns-msgs .ns-msg.user").count(), 0, "nothing was asked yet");
    await page.fill("#lost_from", await page.inputValue("#lost_to"));
    await page.click("text=Ask these desks");
    await visitor.answerCards(["allow"]);
    await visitor.lastAnswer();
    assert.equal(await visitor.text("#count-contacted"), "1");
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
    await visitor.answerCards(["decline", "allow", "allow"]);
    assert.match(await visitor.lastAnswer(), /You declined Port Calder Airport/);
  });
});
