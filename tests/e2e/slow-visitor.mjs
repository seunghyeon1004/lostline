// A visitor who takes their time must not lose the conversation: they read the first
// consent card for 100 seconds, then spend 150 seconds in the desk's own window.
// The runtime gives a message 90 seconds of agent work, so both used to end it.
//
// Runs against the local dev servers with the browser's clock moved forward.
// Usage: npm run test:slow
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { startAll } from "../../tools/dev-server.mjs";
import { policy, toSse } from "./policy-model.mjs";

const ROUTER = "https://llm.e2e.invalid/v1";
const CARD = ".ns-consent:not(.ns-action-window) button[data-d='allow']";
const WAIT = { timeout: 20000 };
const { local: origins } = JSON.parse(await readFile(new URL("../../kit/origins.json", import.meta.url), "utf8"));

const servers = await startAll();
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.clock.install();
  await context.route(`${ROUTER}/**`, route => {
    const request = route.request();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.url().endsWith("/models")) return route.fulfill({ headers, json: { data: [{ id: "m1" }] } });
    return route.fulfill({ headers: { ...headers, "content-type": "text/event-stream" }, body: toSse(policy(request.postDataJSON()), "m1") });
  });
  await context.addInitScript(router => {
    if (localStorage.getItem("nsweb-byok-profiles-v1")) return;
    const updatedAt = new Date().toISOString();
    localStorage.setItem("nsweb-byok-profiles-v1", JSON.stringify({ version: 1, selectedId: "e2e", updatedAt, profiles: [{ id: "e2e", name: "E2E", key: "e2e-key-123456789", model: "m1", router, runner: false, updatedAt }] }));
  }, ROUTER);

  const page = await context.newPage();
  const send = async text => {
    await page.fill("#ns-input", text);
    await page.press("#ns-input", "Enter");
  };
  const answer = async pattern => {
    const reply = page.locator("#ns-msgs .ns-msg.bot").last();
    await page.waitForFunction(
      source => new RegExp(source).test([...document.querySelectorAll("#ns-msgs .ns-msg.bot")].at(-1)?.innerText || ""),
      pattern.source, WAIT,
    ).catch(async () => assert.fail(`Expected ${pattern}, got: ${await reply.innerText()}`));
    return pattern.exec(await reply.innerText());
  };

  await page.goto(origins.lostline);
  await page.waitForFunction(() => /ready/i.test(document.querySelector("#assistant-status")?.textContent || ""), null, WAIT);
  await send("I lost my blue backpack yesterday between the airport and the stadium. I took the metro, Line 2.");
  await page.locator(CARD).first().waitFor(WAIT);
  await context.clock.fastForward(100_000);
  for (let card = 0; card < 3; card++) await page.locator(CARD).first().click(WAIT);
  const [, ref] = await answer(/Blue backpack \((MET-[A-Z2-9]{4})\)/);
  console.log("PASS 100 seconds on a consent card: the desks still answered");

  await send(`It's the ${ref} one: a small brass whistle`);
  await page.locator(CARD).first().click(WAIT);
  await answer(/VERIFIED/);
  await send("Yes, please book the return.");
  await page.locator(CARD).first().click(WAIT);
  const open = page.locator(".ns-action-window button[data-d='open']").last();
  await open.waitFor(WAIT);
  const [desk] = await Promise.all([context.waitForEvent("page"), open.click()]);
  await desk.waitForSelector("#return-name", WAIT);
  await context.clock.fastForward(150_000);
  await desk.fill("#return-name", "Demo Person");
  await desk.fill("#return-phone", "+1 555 0100 999");
  await desk.click("button[type=submit]");
  const [booked] = await answer(/Request number MET-R-[A-Z2-9]{6}/);
  console.log(`PASS 150 seconds in the desk's window: ${booked}`);
} finally {
  await browser.close();
  for (const server of servers) server.close();
}
