// A visitor who takes their time. The runtime gives a message 90 seconds of agent work and
// a desk's window 3 minutes; neither may cost them the claim. The browser's clock is moved.
import assert from "node:assert/strict";
import { test } from "node:test";
import { claimIn, ORIGINS, SAM, Visitor } from "./harness.mjs";

test("Reading a card for 100 seconds and filling in the form for 150 loses nothing", async t => {
  const visitor = await Visitor.arrive(t, { prepare: context => context.clock.install() });
  await visitor.openLostline();
  await visitor.say(SAM);
  await visitor.page.waitForSelector(".ns-consent [data-d=allow]");
  await visitor.context.clock.fastForward(100_000);
  await visitor.answerCards(["allow", "allow", "allow"]);
  assert.match(await visitor.lastAnswer(), /AIR-T4S6/);
  const popup = await visitor.openClaimWindow("AIR-T4S6");
  await visitor.context.clock.fastForward(150_000);
  await claimIn(popup, "a red carabiner");
  assert.match(await visitor.lastAnswer(), /AIR-R-[A-Z0-9]{6}/);
});

test("A window left open ends cleanly, and the desk's own page has no time limit", async t => {
  const visitor = await Visitor.arrive(t, { prepare: context => context.clock.install() });
  await visitor.openLostline();
  await visitor.say(SAM);
  await visitor.answerCards(["allow", "allow", "allow"]);
  await visitor.lastAnswer();
  const popup = await visitor.openClaimWindow("STA-UGXC");
  await visitor.context.clock.fastForward(130_000);
  await popup.waitForSelector("text=This window closes in 45 seconds");
  const closed = popup.waitForEvent("close");
  await visitor.context.clock.fastForward(45_000);
  await closed;
  const page = `${ORIGINS.riverside_stadium}/?claim=STA-UGXC`;
  const answer = await visitor.lastAnswer();
  assert.match(answer, /nothing was booked/);
  assert.ok(answer.includes(page), answer);

  await visitor.page.goto(page);
  await visitor.page.waitForSelector("#return-answer");
  await visitor.context.clock.fastForward(600_000);
  await claimIn(visitor.page, "teddy bear");
  await visitor.page.waitForSelector(".receipt .code");
});
