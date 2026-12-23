// A small store that every copy of a site's function shares.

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
 * Vercel's Runtime Cache, or this process's memory on any other host.
 *
 * :param namespace: Whose records these are. Sites on one hosting account can share a cache,
 *   so nobody reads another's.
 * :return: A promise of an object with get and set.
 */
export async function sharedCache(namespace) {
  if (process.env.VERCEL) {
    const { getCache } = await import("@vercel/functions");
    return getCache({ namespace });
  }
  return new MemoryCache();
}
