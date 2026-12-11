// Calls this desk's own API. Used by the desk's page, its actions and its bridge, which
// all run on this desk's origin, so the API needs no CORS header.
import { DESK } from "./desk-config.js";
import { isoDay, readableDay } from "./catalog.js";

/**
 * A thin client for POST /api/desk.
 */
export class DeskClient {
  static API = new URL("/api/desk", import.meta.url).href;

  /**
   * Post one operation to the desk's API.
   *
   * :param op: search, verify, check_return or return.
   * :param args: The operation's arguments.
   * :return: The API's JSON answer. A refusal comes back as {ok: false, reason}.
   * :raises Error: When the desk cannot be reached or answers with a server error.
   */
  static async call(op, args) {
    const response = await fetch(DeskClient.API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, ...args }),
      credentials: "same-origin",
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (response.status >= 500 || !body) {
      throw new Error(body?.reason || `The desk answered HTTP ${response.status}.`);
    }
    return body;
  }

  /**
   * The desk's public facts, with today's date (Port Calder keeps UTC).
   *
   * :return: Plain JSON.
   */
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
      page: DESK.origin ? `${DESK.origin}/` : null,
    };
  }
}
