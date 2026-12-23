// The message's 90-second clock must not run while a website action waits for the visitor.
import assert from "node:assert/strict";
import test from "node:test";
import { DeadlineClock } from "../../vendor/agentify/runtime/runner.js";
import { MessageClock } from "../../kit/shared/js/message-clock.js";

const LIMIT = 60;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// An engine with the two methods the helper wraps, and a 60 ms message limit.
function setUp() {
  const engine = {
    _makeCtx: options => options,
    actions: { execute: work => work() },
  };
  const clock = new MessageClock(engine);
  const composition = { deadline: Date.now() + LIMIT };
  composition.clock = new DeadlineClock(composition);
  engine._makeCtx({ isTop: true, composition });
  return { engine, clock, composition };
}

test("an action that waits longer than the limit does not end the message", async () => {
  const { engine, composition } = setUp();
  await engine.actions.execute(() => wait(LIMIT * 3));
  assert.equal(composition.clock.signal.aborted, false);
  assert.ok(composition.deadline - Date.now() > LIMIT / 3, "the message keeps the time it had left");
  composition.clock.end();
});

test("overlapping actions hold the clock until the last one is done", async () => {
  const { engine, composition } = setUp();
  await engine.actions.execute(async () => {
    await wait(LIMIT * 2);
    await engine.actions.execute(() => wait(5));
    assert.equal(composition.clock.signal.aborted, false, "the inner action's end must not start the clock");
    await wait(LIMIT * 2);
  });
  assert.equal(composition.clock.signal.aborted, false);
  composition.clock.end();
});

test("a dialog inside an action does not start the clock or count its time twice", async () => {
  const { engine, composition } = setUp();
  const before = composition.deadline - Date.now();
  await engine.actions.execute(async () => {
    const shownAt = Date.now();
    composition.clock.pause();
    await wait(LIMIT * 2);
    composition.deadline += Date.now() - shownAt;
    composition.clock.resume();
    await wait(LIMIT * 2);
  });
  assert.equal(composition.clock.signal.aborted, false);
  const left = composition.deadline - Date.now();
  assert.ok(left <= before + 5, `had ${before} ms, now ${left} ms`);
  composition.clock.end();
});

test("the limit still ends a message whose model calls take too long", async () => {
  const { engine, composition } = setUp();
  await engine.actions.execute(() => wait(5));
  await wait(LIMIT * 2);
  assert.equal(composition.clock.signal.aborted, true);
  composition.clock.end();
});

test("without a running message an action just runs", async () => {
  const engine = { _makeCtx: options => options, actions: { execute: work => work() } };
  new MessageClock(engine);
  assert.equal(await engine.actions.execute(() => "done"), "done");
});
