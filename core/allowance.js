// What a site may spend on the AI model for visitors without a key: a limit for each day,
// and a share of it for each visitor, so that one person cannot use up everybody's.
//
// The amounts live in the cache that all copies of the function share. It has no atomic
// writes and may forget, so this limit is a rough one. The limit that always holds is the
// one on the key itself, at Anthropic.
const SHARE = 0.4;
const KEEP_SECONDS = 24 * 60 * 60;

export class Allowance {
  /**
   * :param options: {cache, daily, clock}. daily is in US dollars.
   */
  constructor({ cache, daily, clock = () => new Date() }) {
    this.cache = cache;
    this.daily = daily;
    this.clock = clock;
    this.lastTurn = Promise.resolve();
  }

  /** What a visitor can still spend today, in US dollars. */
  async left(visitor, day = this.today()) {
    const { total, by } = await this.spent(day);
    return Math.min(this.daily - total, this.daily * SHARE - (by[visitor] || 0));
  }

  /**
   * Put an amount aside for a request before it is made. Requests that arrive together
   * wait for each other here, so they cannot spend the same money twice.
   *
   * :return: A promise of settle(cost), which puts the real cost in place of the amount, or
   *   of null when there is not enough left.
   */
  take(visitor, dollars) {
    const day = this.today();
    return this.inTurn(async () => {
      const enough = await this.left(visitor, day) >= dollars;
      if (!enough) return null;
      await this.add(day, visitor, dollars);
      return cost => this.inTurn(() => this.add(day, visitor, cost - dollars));
    });
  }

  today() {
    return `spent|${this.clock().toISOString().slice(0, 10)}`;
  }

  async spent(day) {
    return (await this.cache.get(day)) || { total: 0, by: {} };
  }

  /** The cache may have forgotten the day in between, so a sum never goes below zero. */
  async add(day, visitor, dollars) {
    const { total, by } = await this.spent(day);
    const plus = amount => Math.max(0, amount + dollars);
    await this.cache.set(day, { total: plus(total), by: { ...by, [visitor]: plus(by[visitor] || 0) } }, { ttl: KEEP_SECONDS });
  }

  inTurn(work) {
    const result = this.lastTurn.then(work);
    this.lastTurn = result.catch(() => {});
    return result;
  }
}
