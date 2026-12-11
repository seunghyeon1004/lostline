// Lostline desk API: the HTTP face of desk-core.js, shared by every desk's serverless
// function (api/desk.js) and the local dev server.
//
// POST /api/desk with a JSON body {op, ...args}:
//   op "search"       -> coarse matches (search_found)
//   op "verify"       -> verified with a claim token, not_verified or locked
//   op "check_return" -> checks a return request before the window asks for details
//   op "return"       -> books the return; the receipt never echoes contact details
//
// The API is same-origin only: it sends no CORS header, needs a JSON body (so a
// cross-site form cannot post to it) and refuses browsers' cross-site requests. Partner
// sites reach it only through this desk's own bridge page, which runs on this origin.
import { createHash } from "node:crypto";
import {
  AttemptLimiter, checkReturn, pickupSlots, requestReturn, searchFound, verifyOwnership,
} from "./desk-core.js";
import { isoDay, readableDay } from "./catalog.js";

const MAX_BODY = 4096;

/**
 * Make the request handler for one desk.
 *
 * :param options: {desk, inventory, secret, clock}. secret is read lazily so a missing
 *   secret fails closed per request.
 * :return: An async function (Request) -> Response.
 */
export function createDeskHandler({ desk, inventory, getSecret, clock = () => new Date() }) {
  const limiter = new AttemptLimiter();
  return async function handle(request) {
    if (request.method !== "POST") {
      return json(405, { ok: false, reason: "Use POST with a JSON body." }, { Allow: "POST" });
    }
    if (request.headers.get("sec-fetch-site") === "cross-site") {
      return json(403, { ok: false, reason: "This desk's API only answers its own pages." });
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
    const secret = getSecret();
    if (!secret || secret.length < 16) {
      return json(503, { ok: false, reason: "This desk is not configured yet (no server secret)." });
    }
    const now = clock();
    const { op, ...args } = body;
    switch (op) {
      case "search":
        return json(200, { ...searchFound(inventory, args, now), desk: desk.name });
      case "verify": {
        const clientKey = clientKeyOf(request);
        return json(200, verifyOwnership(inventory, args, { limiter, clientKey, secret, desk, now }));
      }
      case "check_return": {
        const checked = checkReturn(inventory, desk, args, { secret, now, needContact: false });
        if (!checked.ok) {
          return json(200, checked);
        }
        return json(200, {
          ok: true,
          item_ref: checked.item.id,
          label: `${checked.item.colours[0].charAt(0).toUpperCase()}${checked.item.colours[0].slice(1)} ${checked.item.category}`,
          pickup_options: pickupSlots(desk, now),
        });
      }
      case "return":
        return json(200, requestReturn(inventory, desk, args, { secret, now }));
      case "info":
        return json(200, { ok: true, ...publicDeskInfo(desk, now) });
      default:
        return json(400, { ok: false, reason: "op must be search, verify, check_return, return or info.", field: "op" });
    }
  };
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
 * A per-caller key for the attempt limit: a hash of the client address, so the limiter
 * never keeps a raw IP address.
 *
 * :param request: The request.
 * :return: A short hash.
 */
function clientKeyOf(request) {
  const forwarded = request.headers.get("x-real-ip")
    || String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim()
    || "local";
  return createHash("sha256").update(`lostline|${forwarded}`).digest("hex").slice(0, 16);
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
