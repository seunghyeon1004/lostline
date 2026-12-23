// What a demo desk remembers for two hours: the items handed in at its open counter, the
// returns booked, and wrong answers.
//
// On Vercel it lives in the Runtime Cache, so every copy of the function sees the same. On
// any other host it lives in this process's memory. Within one copy, whatever reads, decides
// and then writes goes through inTurn, one after the other. Two copies that write in the
// same instant can still lose one write, because the cache has no atomic writes. A real desk
// connects its own database here, behind the same methods.
export const KEEP_SECONDS = 2 * 60 * 60;
export const MAX_HANDED_IN = 24;
const MAX_BOOKINGS = 60;

/** A cache with the Runtime Cache's get and set, in this process's memory. */
export class MemoryCache {
  constructor(clock = () => Date.now()) {
    this.clock = clock;
    this.entries = new Map();
  }

  async get(key) {
    const entry = this.entries.get(key);
    if (!entry || entry.until <= this.clock()) return null;
    return structuredClone(entry.value);
  }

  async set(key, value, { ttl }) {
    this.entries.set(key, { value: structuredClone(value), until: this.clock() + ttl * 1000 });
  }
}

/**
 * The cache every copy of a desk's function shares, or this process's memory elsewhere.
 *
 * :param namespace: The desk's id, so desks never read each other's records.
 * :return: A promise of an object with get and set.
 */
export async function sharedCache(namespace) {
  if (process.env.VERCEL) {
    const { getCache } = await import("@vercel/functions");
    return getCache({ namespace });
  }
  return new MemoryCache();
}

export class DeskStore {
  constructor(cache = new MemoryCache()) {
    this.cache = cache;
    this.turns = new Map();
  }

  /**
   * Run work that reads the records, decides and writes. Work with the same key waits
   * until the work before it is done, so nothing changes between its read and its write.
   *
   * :param key: What the work is about, such as "bookings".
   * :param work: An async function.
   * :return: A promise of the work's result.
   */
  inTurn(key, work) {
    const result = (this.turns.get(key) || Promise.resolve()).then(work);
    const done = result.catch(() => {}).then(() => {
      if (this.turns.get(key) === done) this.turns.delete(key);
    });
    this.turns.set(key, done);
    return result;
  }

  /** The items handed in at the counter, newest first. They hold the private answers. */
  async handedIn() {
    return (await this.cache.get("handed-in")) || [];
  }

  async handIn(item) {
    const items = [item, ...(await this.handedIn())].slice(0, MAX_HANDED_IN);
    await this.cache.set("handed-in", items, { ttl: KEEP_SECONDS });
  }

  /** The returns booked, newest first. Never the owners' contact details. */
  async bookings() {
    return (await this.cache.get("bookings")) || [];
  }

  async book(booking) {
    const bookings = [booking, ...(await this.bookings())].slice(0, MAX_BOOKINGS);
    await this.cache.set("bookings", bookings, { ttl: KEEP_SECONDS });
  }

  /** The wrong answers counted under a key: {misses, lockedUntil}, or null. */
  async misses(key) {
    return this.cache.get(`misses|${key}`);
  }

  async saveMisses(key, entry, seconds) {
    await this.cache.set(`misses|${key}`, entry, { ttl: seconds });
  }
}
