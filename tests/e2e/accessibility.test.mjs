// Every state a visitor goes through, checked by axe-core against WCAG 2.2 A and AA and its
// own best practices, and for its width: 15 states on a computer and the same 15 on a phone.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { ORIGINS, Visitor } from "./harness.mjs";

const AXE = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

describe("Accessibility", { concurrency: true }, () => ["computer", "phone"].forEach(size => {
  test(`15 states on a ${size} pass axe and fit its screen`, async t => {
    const visitor = await Visitor.arrive(t, { phone: size === "phone" });
    const { page } = visitor;
    const found = {};
    const check = async (tab, state) => {
      await tab.waitForTimeout(200); // Colours change over 150 ms.
      await tab.evaluate(AXE);
      found[state] = await tab.evaluate(async rules => {
        const { violations } = await axe.run(document, { runOnly: rules });
        const problems = violations.flatMap(({ id, nodes }) => nodes.map(node => `${id}: ${node.target.join(" ")}`));
        const { scrollWidth } = document.documentElement;
        if (scrollWidth > innerWidth || innerWidth > screen.width) problems.push(`${scrollWidth} px wide in a window of ${innerWidth} px`);
        return problems;
      }, RULES);
    };
    const openAll = open => page.evaluate(open => document.querySelectorAll("details").forEach(part => { part.open = open; }), open);

    await visitor.openLostline();
    await check(page, "start");
    await openAll(true);
    await check(page, "every part open");
    await openAll(false);
    await page.click("#examples button:first-child");
    await page.waitForSelector(".ns-consent [data-d=allow]");
    await check(page, "a consent card");
    await visitor.answerCards(["allow", "allow", "decline"]);
    await visitor.lastAnswer();
    await check(page, "the matches");

    const popup = await visitor.openClaimWindow("MET-E82M");
    await check(popup, "the desk's window");
    await popup.fill("#return-answer", "a small brass whistle");
    await popup.click("button:has-text('Check my answer')");
    await popup.waitForSelector("#return-name");
    await popup.click("button:has-text('Book this return')");
    await popup.waitForSelector("#return-name-error");
    await check(popup, "a missing name");
    await popup.fill("#return-name", "Sam Example");
    await popup.fill("#return-phone", "+1 555 0199 123");
    await popup.click("button:has-text('Book this return')");
    await page.waitForSelector("#receipt-list li");
    await visitor.lastAnswer();
    await check(page, "a booked return");

    for (const [name, origin] of Object.entries(ORIGINS).filter(([name]) => name !== "lostline")) {
      await page.goto(`${origin}/?category=backpack&colour=blue`);
      await page.waitForFunction(() => /^Ready/.test(document.querySelector("#assistant-status").textContent));
      await check(page, `${name}, a search`);
      await page.goto(`${origin}/counter.html`);
      await page.waitForLoadState("networkidle");
      await check(page, `${name}, its counter`);
    }
    assert.equal(Object.keys(found).length, 15);
    assert.deepEqual(Object.entries(found).filter(([, problems]) => problems.length), []);
  });
}));
