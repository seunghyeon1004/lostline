// A desk's own page, used directly: with the form, and with the desk's assistant.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { claimIn, ORIGINS, settled, Visitor } from "./harness.mjs";

const METRO = `${ORIGINS.calder_metro}/`;

describe("A desk's own page", { concurrency: true }, () => {
  test("An owner finds and claims an item with the forms alone, using the keyboard", async t => {
    const { page, errors } = await Visitor.arrive(t, { name: "forms" });
    await page.goto(METRO);
    await page.selectOption("#category", "backpack");
    await page.selectOption("#colour", "blue");
    await page.evaluate(() => { document.querySelector("#lost_from").value = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); });
    await page.focus("#search-form button");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".match");
    assert.ok(!(await page.innerText("#search-results")).includes("zip"), "the question is not shown before the claim");
    await page.focus(".match button");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#return-answer:focus");
    await page.keyboard.type("a brass whistle");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#claim-title:focus:has-text('Book its return')");
    await page.click("button:has-text('Book this return')");
    await page.waitForSelector("#return-name-error:has-text('full name')");
    assert.equal(await page.locator("#return-address").isVisible(), false);
    await page.fill("#return-name", "Sam Example");
    await page.fill("#return-phone", "+1 555 0199 123");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".receipt .code");
    const number = await page.innerText(".receipt .code");
    assert.match(number, /^MET-R-[A-Z0-9]{6}$/);

    // Their plans change. They claim it again, two pickup times later.
    await settled();
    await page.goto(`${METRO}?claim=MET-E82M`);
    await claimIn(page, "a brass whistle", 2);
    await page.waitForSelector(".receipt .code");
    assert.equal(await page.innerText(".receipt .code"), number);
    assert.match(await page.innerText(".receipt"), / 18:00 at the counter/);
    assert.deepEqual(errors, []);
  });

  test("Three wrong answers lock an item", async t => {
    const { page } = await Visitor.arrive(t, { name: "guesser" });
    // No other scenario claims this item. On the live site the lock really lasts 15 minutes.
    await page.goto(`${METRO}?claim=MET-PJCX`);
    for (const [guess, left] of [["a bear", "2 attempts left"], ["a coin", "1 attempt left"]]) {
      await page.fill("#return-answer", guess);
      await page.click("button:has-text('Check my answer')");
      await page.waitForSelector(`text=${left}`);
    }
    await page.fill("#return-answer", "a key");
    await page.click("button:has-text('Check my answer')");
    await page.waitForSelector("text=now locked for 15 minutes");
    await page.reload();
    await page.fill("#return-answer", "a spiral notebook");
    await page.click("button:has-text('Check my answer')");
    await page.waitForSelector("text=Too many wrong answers");
  });

  test("A link to an item the desk does not have says so", async t => {
    const { page } = await Visitor.arrive(t, { name: "old link" });
    await page.goto(`${METRO}?claim=MET-ZZZZ`);
    await page.waitForSelector("#claim-panel:has-text('No item with that reference at this desk')");
  });

  test("The desk's own assistant searches, opens the form and refuses to post abroad", async t => {
    const visitor = await Visitor.arrive(t, { name: "asker" });
    await visitor.page.goto(METRO);
    await visitor.page.waitForFunction(() => /^Ready/.test(document.querySelector("#assistant-status").textContent));
    await visitor.say("I lost a blue backpack yesterday");
    assert.match(await visitor.lastAnswer(), /MET-E82M/);
    await visitor.say("Claim MET-E82M");
    assert.match(await visitor.lastAnswer(), /claim form is open on this page/);
    await visitor.page.waitForSelector("#claim-panel #return-answer");
    await visitor.say("Can you post my item abroad?");
    assert.match(await visitor.lastAnswer(), /No, not abroad\. No courier/);
    await claimIn(visitor.page, "brass whistle");
    await visitor.page.waitForSelector(".receipt .code");
    assert.deepEqual(visitor.errors, []);
  });
});
