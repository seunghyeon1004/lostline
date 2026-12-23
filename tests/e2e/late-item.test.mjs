// An item that reaches a desk after the first search, two people who want it, and what the
// browser remembers.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { claimIn, ORIGINS, SAM, settled, Visitor } from "./harness.mjs";

describe("Later the same day", { concurrency: true }, () => {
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
    await settled();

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
    await settled();
    await other.page.fill("#return-answer", "paper crane");
    const [reply] = await Promise.all([other.page.waitForResponse(/\/api\/desk$/), other.page.click("text=Check my answer")]);
    assert.match(await reply.text(), /No item with that reference/);
    await other.page.waitForSelector("text=No item with that reference");

    // Nothing new is said to be new twice.
    await owner.say("Anything new?");
    await owner.answerCards(["allow", "allow"]);
    assert.match(await owner.lastAnswer(), /Nothing new since you last looked/);
    assert.deepEqual([...owner.errors, ...other.errors], []);
  });

  test("After a reload the map still shows who knows, until the visitor forgets the report", async t => {
    const sam = await Visitor.arrive(t);
    const { page } = sam;
    const filled = () => page.locator(".desk:has(.status:is([data-state=contacted], [data-state=found], [data-state=booked]))").count();
    await sam.openLostline();
    await sam.say(SAM);
    await sam.answerCards(["allow", "allow", "decline"]);
    await sam.lastAnswer();
    const popup = await sam.openClaimWindow("MET-E82M");
    await claimIn(popup, "a small brass whistle");
    await sam.lastAnswer();
    assert.equal(await filled(), 2);

    await sam.openLostline();
    assert.equal(await filled(), 2);
    assert.match(await sam.text("#desk-list"), /You declined: not contacted/);

    // One yes is enough for a desk to know, so a later no does not empty its stop.
    await page.click("#report-actions >> text=Check again");
    await sam.answerCards(["decline", "decline", "decline"]);
    assert.match(await sam.lastAnswer(), /You said no to every desk, so nobody was asked/);
    assert.equal(await filled(), 2);

    await page.click("text=Forget my report");
    assert.equal(await filled(), 0);
    await sam.openLostline();
    assert.equal(await filled(), 0);
    assert.match(await sam.text("#receipt-list"), /MET-R-[A-Z0-9]{6}[\s\S]*Central Station/, "a booked return is not part of the report");
    await page.click("text=Forget these returns");
    assert.equal(await page.isVisible("#returns"), false);
    assert.deepEqual(sam.errors, []);
  });

  test("\"Always allow\" ends the cards for that desk only, until the page is loaded again", async t => {
    const owner = await Visitor.arrive(t);
    const cards = owner.page.locator(".ns-consent:not(.ns-action-window) .ns-consent-sub");
    await owner.openLostline();
    // Not the umbrella: the owner of the first scenario hands one in at the same time.
    await owner.say("I left my grey scarf in a cab to the stadium today.");
    await owner.answerCards(["always", "allow"]);
    await owner.lastAnswer();
    const [always, other] = await cards.allInnerTexts();

    await owner.say("Anything new?");
    await owner.answerCards(["allow"]);
    assert.match(await owner.lastAnswer(), /Nothing new since you last looked/);
    assert.deepEqual(await cards.allInnerTexts(), [always, other, other]);

    await owner.openLostline();
    await owner.page.click("#report-actions >> text=Check again");
    await owner.answerCards(["allow", "allow"]);
    await owner.lastAnswer();
    assert.deepEqual((await cards.allInnerTexts()).sort(), [always, other].sort());
    assert.deepEqual(owner.errors, []);
  });
});
