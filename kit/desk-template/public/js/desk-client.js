// Calls this desk's own API. The desk's page, its actions and its bridge all run on this
// desk's origin, so the API needs no CORS header.
import { isoDay, readableDay } from "./catalog.js";
import { DESK } from "./desk-config.js";

export class DeskClient {
  static API = new URL("/api/desk", import.meta.url).href;

  /**
   * Ask the desk something that changes nothing.
   *
   * :param op: search, item or counter.
   * :param params: The operation's arguments. A list is sent as repeated parameters.
   * :return: The desk's JSON answer. A refusal comes back as {ok: false, reason}.
   */
  static read(op, params = {}) {
    const url = new URL(DeskClient.API);
    url.searchParams.set("op", op);
    for (const [name, value] of Object.entries(params)) {
      for (const entry of [value ?? []].flat()) url.searchParams.append(name, entry);
    }
    return DeskClient.request(url);
  }

  /** Send the desk an answer, a return or a handed-in item: verify, return or hand_in. */
  static write(op, args) {
    return DeskClient.request(DeskClient.API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, ...args }),
    });
  }

  /** :raises Error: When the desk cannot be reached or answers with a server error. */
  static async request(url, options) {
    const response = await fetch(url, options);
    const body = await response.json().catch(() => null);
    if (response.status >= 500 || !body) {
      throw new Error(body?.reason || `The desk answered HTTP ${response.status}.`);
    }
    return body;
  }

  /** The desk's public facts, with today's date (Port Calder keeps UTC). */
  static info() {
    const today = isoDay(new Date());
    return {
      desk: DESK.name,
      operator: DESK.operator,
      city: "Port Calder (fictional demo city)",
      today,
      today_readable: readableDay(today),
      hours: DESK.hours.text,
      location: DESK.location,
      phone: DESK.phone,
      zones: DESK.zones,
      holding_days: DESK.holding_days,
      courier: DESK.courier || "No courier: pickup at the counter only.",
      bring: "Photo ID that matches the name on the return request.",
      page: `${DESK.origin}/`,
    };
  }
}
