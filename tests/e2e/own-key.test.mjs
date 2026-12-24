// A visitor with their own AI key, whose provider fails in the middle of a claim.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { claimIn, KEY, SAM, useOwnKey, Visitor } from "./harness.mjs";

describe("The visitor's own AI key", { concurrency: true }, () => {
  test("A claim survives a provider that is rate limited and then down", async t => {
    // The desk agent's claim call: one 429, then 503 until every retry has failed once.
    const faults = [429, 503, 503, 503];
    const visitor = await Visitor.arrive(t, {
      prepare: context => useOwnKey(context, body => {
        const isDesk = /lost-property desk of/.test(JSON.stringify(body.messages[0]));
        const claims = /CLAIM item=/.test(JSON.stringify(body.messages.at(-1)));
        return isDesk && claims && faults.length ? { status: faults.shift() } : null;
      }),
    });
    await visitor.openLostline();
    await visitor.say(SAM);
    await visitor.answerCards(["allow", "allow", "allow"]);
    await visitor.lastAnswer();
    await visitor.page.click('.match[data-item="STA-UGXC"] button');
    await visitor.answerCards(["allow"]);
    await visitor.page.waitForSelector(".retry-step", { timeout: 45_000 });
    assert.equal(faults.length, 0);

    // The same step again: the desk was allowed for it, so there is no second card.
    const cards = await visitor.page.locator(".ns-consent:not(.ns-action-window)").count();
    const opened = visitor.context.waitForEvent("page");
    await visitor.page.click(".retry-step");
    await visitor.page.click(".ns-action-window [data-d=open]");
    const popup = await opened;
    await popup.waitForSelector("#return-answer");
    assert.equal(await visitor.page.locator(".ns-consent:not(.ns-action-window)").count(), cards);
    assert.ok(!JSON.stringify(await popup.evaluate(() => ({ ...localStorage, ...sessionStorage }))).includes(KEY), "the desk's site has no key");
    await claimIn(popup, "a teddy bear");
    assert.match(await visitor.lastAnswer(), /STA-R-[A-Z0-9]{6}/);

    // The key goes to the visitor's provider only.
    const withKey = visitor.requests.filter(({ url, headers, body }) => (url + JSON.stringify(headers) + body).includes(KEY));
    assert.ok(withKey.length > 0);
    assert.ok(withKey.every(({ url }) => url.startsWith("https://llm.e2e.invalid/")));
  });

  test("A yes ends with the report or the chat it was for", async t => {
    let down = true;
    const visitor = await Visitor.arrive(t, {
      prepare: context => useOwnKey(context, body => {
        const claims = /lost-property desk of/.test(JSON.stringify(body.messages[0])) && /CLAIM item=/.test(JSON.stringify(body.messages.at(-1)));
        return claims && down ? { status: 401 } : null;
      }),
    });
    await visitor.openLostline();
    await visitor.say(SAM);
    await visitor.answerCards(["allow", "allow", "allow"]);
    await visitor.lastAnswer();
    // The visitor says yes, and the provider fails before the desk's window opens. Twice.
    const claimThis = '.match[data-item="MET-E82M"] button';
    await visitor.page.click(claimThis);
    await visitor.answerCards(["allow"]);
    await visitor.lastAnswer();
    await visitor.page.click("#ns-newchat");
    await visitor.page.click(claimThis);
    await visitor.answerCards(["allow"]);
    await visitor.lastAnswer();
    down = false;
    await visitor.page.click("text=Forget my report");
    await visitor.say("Claim MET-E82M");
    await visitor.answerCards(["allow"]);
    await visitor.page.waitForSelector(".ns-action-window [data-d=open]");
  });

  test("Pressing an example twice sends it once", async t => {
    // With the visitor's own key, the runtime asks the provider for its models first.
    const visitor = await Visitor.arrive(t, { prepare: context => useOwnKey(context) });
    await visitor.openLostline();
    await visitor.page.locator("#examples button:last-child").evaluate(button => [button.click(), button.click()]);
    await visitor.page.waitForSelector("#ns-msgs .ns-msg.user");
    await visitor.lastAnswer();
    await visitor.page.waitForTimeout(500);
    assert.equal(await visitor.page.locator("#ns-msgs .ns-msg.user").count(), 1);
    await visitor.page.click("#examples button:last-child");
    await visitor.page.locator("#ns-msgs .ns-msg.user").nth(1).waitFor();
  });
});
