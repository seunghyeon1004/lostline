// Keeps the runtime's 90-second limit for the agents' own work, not for the visitor's.
//
// The runtime gives each chat message 90 seconds of model calls. It stops that clock while
// one of its own dialogs is open. It does not stop it while a website action waits for the
// visitor, such as when they fill in a desk's window or read a consent card that an action
// asked for. Someone who takes two minutes there would be told that the agents ran out of
// time, although the desk had booked their return.
//
// Website actions have their own time limits, so this holds the message's clock while one
// runs. It changes nothing else: every model call is still held to the 90 seconds.
export class MessageClock {
  /**
   * Watch an engine's messages and hold their clock during website actions.
   *
   * :param engine: The runtime's Engine, already booted.
   */
  constructor(engine) {
    this.message = null;
    this.holds = new WeakMap();
    const makeCtx = engine._makeCtx.bind(engine);
    engine._makeCtx = options => {
      if (options.isTop) this.message = options.composition;
      return makeCtx(options);
    };
    const execute = engine.actions.execute.bind(engine.actions);
    engine.actions.execute = (...args) => this.hold(() => execute(...args));
  }

  /**
   * Run some work with the message's clock stopped, then move its deadline on by as long.
   * Actions overlap: one of ours asks several desks, and each desk runs its own action. So
   * the clock starts again only when the last one is done, whoever asks for it before.
   *
   * :param work: An async function.
   * :return: What the work returns.
   */
  async hold(work) {
    const message = this.message;
    const clock = message?.clock;
    if (!clock) return work();
    let held = this.holds.get(message);
    if (!held) {
      held = { actions: 0, since: Date.now(), deadline: message.deadline };
      this.holds.set(message, held);
      clock.pause();
      clock.resume = () => {};
    }
    held.actions += 1;
    try {
      return await work();
    } finally {
      held.actions -= 1;
      if (held.actions === 0) {
        this.holds.delete(message);
        message.deadline = held.deadline + (Date.now() - held.since);
        delete clock.resume;
        clock.resume();
      }
    }
  }
}
