// What a demo desk remembers for two hours: the items handed in at its open counter, the
// returns booked, and wrong answers.
//
// On Vercel it lives in the Runtime Cache, which all copies of the function share. On any
// other host it lives in this process's memory. Within one copy, whatever reads, decides and
// then writes goes through inTurn, one after the other. Between copies a new record takes up
// to a second to show (0.8 seconds in our measurements), and of two writes in that time one
// can get lost. A real desk connects its own database here, behind the same methods.
import { MemoryCache } from "./shared-cache.js";

export const KEEP_SECONDS = 2 * 60 * 60;
export const MAX_HANDED_IN = 24;
const MAX_BOOKINGS = 60;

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

  /** Keep a booking, in place of the one this visitor had for the same item. */
  async book(booking) {
    const others = (await this.bookings()).filter(b => b.visitor !== booking.visitor || b.receipt.item_ref !== booking.receipt.item_ref);
    await this.cache.set("bookings", [booking, ...others].slice(0, MAX_BOOKINGS), { ttl: KEEP_SECONDS });
  }

  /** The wrong answers counted under a key: {misses, lockedUntil}, or null. */
  async misses(key) {
    return this.cache.get(`misses|${key}`);
  }

  async saveMisses(key, entry, seconds) {
    await this.cache.set(`misses|${key}`, entry, { ttl: seconds });
  }
}
