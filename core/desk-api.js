// Lostline desk API: the HTTP face of desk-core.js, shared by every desk's serverless
// function (api/desk.js) and the local dev server.
//
// GET /api/desk?op=… changes nothing:
//   search   coarse matches
//   item     one item with its question, for this desk's own claim form
//   info     the desk's public facts
//   counter  the demo counter: its lists, what was handed in, and this visitor's returns
// POST /api/desk with a JSON body {op, ...args}:
//   verify   checks an answer: verified with a claim token, not_verified or locked
//   return   books the return; the receipt never echoes contact details
//   hand_in  adds an item at the demo counter
//
// The API is same-origin only: it sends no CORS header, needs a JSON body for anything that
// writes (so a cross-site form cannot post to it) and refuses browsers' cross-site requests.
// Partner sites reach it only through this desk's own bridge, which runs on this origin.
import { createHash } from "node:crypto";
import {
  attemptKey, AttemptLimiter, claimQuestion, handInItem, LOCK_MS, publicView, requestReturn, searchFound,
  verifyOwnership,
} from "./desk-core.js";
import { COUNTER_QUESTIONS } from "./counter-list.js";
import { DeskStore } from "./desk-store.js";
import { isoDay, readableDay } from "./catalog.js";

const MAX_BODY = 4096;
const MAX_HAND_INS_PER_VISITOR = 6;
// Everyone sees a new item at the counter this long, then only the visitor who handed it in.
export const NEW_ITEM_MS = 10 * 60_000;

class DeskApi {
  constructor({ desk, inventory, getSecret, store, clock, onBooked }) {
    this.desk = desk;
    this.inventory = inventory;
    this.getSecret = getSecret;
    this.store = store;
    this.clock = clock;
    this.onBooked = onBooked;
    this.limiter = new AttemptLimiter();
  }

  static READS = ["search", "item", "info", "counter"];
  static WRITES = ["verify", "return", "hand_in"];

  async handle(request) {
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return json(403, { ok: false, reason: "This desk's API only answers its own pages." });
    }
    if (request.method === "GET") {
      return this.read(new URL(request.url).searchParams, request);
    }
    if (request.method !== "POST") {
      return json(405, { ok: false, reason: "Use GET to read, or POST with a JSON body." }, { Allow: "GET, POST" });
    }
    if (!String(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
      return json(415, { ok: false, reason: "Send Content-Type: application/json." });
    }
    const text = await request.text();
    if (text.length > MAX_BODY) {
      return json(413, { ok: false, reason: "Request too large." });
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json(400, { ok: false, reason: "The body is not valid JSON." });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(400, { ok: false, reason: "The body must be a JSON object." });
    }
    return this.write(body, request);
  }

  async read(params, request) {
    const now = this.clock();
    const visitor = visitorKey(request);
    switch (params.get("op")) {
      case "search": {
        const query = {
          category: params.get("category"),
          colours: params.getAll("colours"),
          lost_from: params.get("lost_from"),
          lost_to: params.get("lost_to") || undefined,
          zones: params.getAll("zones"),
        };
        return json(200, { ...searchFound(this.inventory, query, now, await this.unclaimed(visitor, now)), desk: this.desk.name });
      }
      case "item":
        return json(200, claimQuestion([...await this.unclaimed(visitor, now), ...this.inventory], params.get("item_ref"), now));
      case "info":
        return json(200, { ok: true, ...publicDeskInfo(this.desk, now) });
      case "counter":
        return json(200, {
          ok: true,
          questions: COUNTER_QUESTIONS.map(q => ({ id: q.id, question: q.question, answers: q.answers.map(({ id, text }) => ({ id, text })) })),
          handed_in: (await this.unclaimed(visitor, now)).map(item => publicView(item, now)),
          your_returns: (await this.store.bookings()).filter(b => b.visitor === visitor).map(b => b.receipt),
        });
      default:
        return json(400, { ok: false, reason: `To read, op must be one of: ${DeskApi.READS.join(", ")}.`, field: "op" });
    }
  }

  async write({ op, ...args }, request) {
    const now = this.clock();
    const visitor = visitorKey(request);
    const secret = this.getSecret();
    if (!secret || secret.length < 16) {
      return json(503, { ok: false, reason: "This desk is not configured yet (no server secret)." });
    }
    switch (op) {
      case "verify":
        return json(200, await this.store.inTurn(attemptKey(args.item_ref, visitor), () => this.verify(args, visitor, secret, now)));
      case "return":
        return json(200, await this.store.inTurn("bookings", () => this.bookReturn(args, visitor, secret, now)));
      case "hand_in":
        return json(200, await this.store.inTurn("handed-in", () => this.handIn(args, visitor, now)));
      default:
        return json(400, { ok: false, reason: `To write, op must be one of: ${DeskApi.WRITES.join(", ")}.`, field: "op" });
    }
  }

  /**
   * The items at the counter whose return nobody has booked yet. The next visitor finds the
   * demo as it was made. New items show to everyone, because the address by which the desk
   * knows a visitor can change between the counter and the search.
   */
  async unclaimed(visitor, now) {
    const [items, bookings] = await Promise.all([this.store.handedIn(), this.store.bookings()]);
    const booked = new Set(bookings.map(b => b.receipt.item_ref));
    return items.filter(item => !booked.has(item.id) && (item.by === visitor || now - item.at < NEW_ITEM_MS));
  }

  /** Check one answer. Guesses sent at the same time still count one by one: see write. */
  async verify(args, visitor, secret, now) {
    const key = attemptKey(args.item_ref, visitor);
    this.limiter.restore(key, await this.store.misses(key));
    const items = [...await this.unclaimed(visitor, now), ...this.inventory];
    const result = verifyOwnership(items, args, { limiter: this.limiter, clientKey: visitor, secret, desk: this.desk, now });
    if (result.result === "verified" || result.attempts_left !== undefined) {
      await this.store.saveMisses(key, this.limiter.entries.get(key) || null, LOCK_MS / 1000);
    }
    return result;
  }

  /**
   * Book a return. An item from the counter goes to one person only. Every visitor of the
   * demo can book a seeded item once, so one judge does not take it from the next.
   */
  async bookReturn(args, visitor, secret, now) {
    const handedIn = await this.store.handedIn();
    const result = requestReturn([...handedIn, ...this.inventory], this.desk, args, { secret, now });
    if (!result.ok) {
      return result;
    }
    const { item_ref: itemRef } = result.receipt;
    const single = handedIn.some(item => item.id === itemRef);
    const earlier = (await this.store.bookings()).find(b => b.receipt.item_ref === itemRef && (single || b.visitor === visitor));
    if (!earlier) {
      await this.onBooked({ receipt: result.receipt, contact: args.contact });
      await this.store.book({ visitor, receipt: result.receipt });
      return result;
    }
    return earlier.visitor === visitor
      ? { ok: true, receipt: earlier.receipt, already_booked: true }
      : { ok: false, reason: `Someone has already booked the return of this item. If it is yours, call ${this.desk.phone}.` };
  }

  async handIn(args, visitor, now) {
    const handedIn = await this.store.handedIn();
    if (handedIn.filter(item => item.by === visitor).length >= MAX_HAND_INS_PER_VISITOR) {
      return { ok: false, reason: `You have handed in ${MAX_HAND_INS_PER_VISITOR} items here. The desk forgets them after two hours.` };
    }
    const result = handInItem(this.desk, args, [...handedIn, ...this.inventory], now);
    if (!result.ok) {
      return result;
    }
    await this.store.handIn({ ...result.item, by: visitor, at: Number(now) });
    return { ok: true, item: publicView(result.item, now), question: result.item.question };
  }
}

/**
 * Make the request handler for one desk.
 *
 * :param options: {desk, inventory, getSecret, store, clock, onBooked}. The secret is read
 *   on each request, so a missing one fails closed. onBooked({receipt, contact}) hands a
 *   booking to the desk's staff. Nothing else keeps the contact details, and if it throws,
 *   nothing is booked.
 * :return: An async function (Request) -> Response.
 */
export function createDeskHandler({ desk, inventory, getSecret, store = new DeskStore(), clock = () => new Date(), onBooked = () => {} }) {
  const api = new DeskApi({ desk, inventory, getSecret, store, clock, onBooked });
  return request => api.handle(request);
}

/**
 * The desk's public facts, as on its page.
 *
 * :param desk: The desk config.
 * :param now: The current time.
 * :return: Name, hours, zones, location, phone, holding period and today.
 */
export function publicDeskInfo(desk, now) {
  const today = isoDay(now);
  return {
    desk: desk.name,
    operator: desk.operator,
    today,
    today_readable: readableDay(today),
    hours: desk.hours.text,
    location: desk.location,
    phone: desk.phone,
    zones: desk.zones,
    holding_days: desk.holding_days,
    courier: desk.courier || "No courier: pickup at the counter only.",
    bring: "Photo ID that matches the name on the return request.",
  };
}

/**
 * A key for one visitor: a hash of their address, so the desk never keeps the address.
 *
 * :param request: The request.
 * :return: A short hash.
 */
function visitorKey(request) {
  const address = request.headers.get("x-real-ip")
    || String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim()
    || "local";
  return createHash("sha256").update(`lostline|${address}`).digest("hex").slice(0, 16);
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}
