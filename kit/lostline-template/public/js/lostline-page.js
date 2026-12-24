// Lostline's page: the visitor's report, the desks on their route and the returns they
// booked. The form and the assistant's actions (site-actions.js) use the same operations.
import { messageButton } from "./assistant.js";
import { Board } from "./board.js";
import { CATEGORIES, COLOURS, daysAgo, readableDay } from "./catalog.js";
import { el, fillSelect } from "./dom.js";
import { DESKS } from "./lostline-config.js";
import { describeReport, Memory, reportFromWords } from "./report.js";

// How long the desks' answers to a report stand in for asking the same thing again.
const FRESH_MS = 10 * 60_000;

export class LostlinePage {
  static page = null;

  constructor() {
    this.memory = new Memory();
    this.board = new Board(document.querySelector("#desk-list"));
    // DeskCalls, once the assistant has loaded.
    this.calls = null;
    // The last search that every desk answered: {report, result, at}.
    this.answered = null;
    this.summary = document.querySelector("#report-summary");
    document.querySelector("#report-actions").append(messageButton("Check again", "Check again"), forgetButton("Forget my report", () => {
      this.calls?.reportForgotten();
      this.memory.forgetReport();
      this.answered = null;
      this.board.reset(null);
      this.showReport();
    }));
    document.querySelector("#returns").append(forgetButton("Forget these returns", () => {
      this.memory.save({ returns: [] });
      this.showReturns();
    }));
    this.startForm(document.querySelector("#report-form"));
    this.board.reset(this.memory.report);
    for (const [host, yes] of Object.entries(this.memory.asked)) {
      this.board.setStatus(host, yes ? "contacted" : "declined", yes ? "Asked before" : "You declined: not contacted");
    }
    this.showReport();
    this.showReturns();
  }

  /**
   * The visitor has answered a desk's card. One yes is enough for a desk to know what was
   * lost, so its stop stays filled for this report, also after a later no or a reload.
   */
  cardAnswered(host, yes) {
    const { asked } = this.memory;
    this.memory.save({ asked: { ...asked, [host]: yes || Boolean(asked[host]) } });
    if (yes) this.board.setStatus(host, "contacted", "You said yes: in contact");
    else if (asked[host]) this.board.setStatus(host, "contacted", "You said no this time");
    else this.board.setStatus(host, "declined", "You declined: not contacted");
  }

  /** The form writes the sentence for the visitor. It goes through the chat like any other. */
  startForm(form) {
    const fields = form.elements;
    fillSelect(fields.category, CATEGORIES);
    fillSelect(fields.colour, ["", ...COLOURS]);
    const today = daysAgo(0);
    Object.assign(fields.lost_from, { value: daysAgo(3), max: today, required: true });
    Object.assign(fields.lost_to, { value: today, max: today });
    const route = document.querySelector("#route-options");
    for (const desk of DESKS) {
      const input = Object.assign(el("input"), { type: "checkbox", name: "route", value: desk.key, id: `route-${desk.key}`, checked: true });
      const label = Object.assign(el("label", desk.operator), { htmlFor: input.id });
      const row = el("div", "", "choice-row");
      row.append(input, label);
      route.append(row);
    }
    form.querySelector(".actions").append(messageButton("Ask these desks", () => {
      const places = new FormData(form).getAll("route").map(key => `the ${key}`).join(" and ");
      route.querySelector("input").setCustomValidity(places ? "" : "Tick at least one desk.");
      fields.lost_to.min = fields.lost_from.value;
      if (!form.reportValidity()) return "";
      const item = [fields.colour.value, fields.category.value].filter(Boolean).join(" ");
      return `I lost my ${item} between ${fields.lost_from.value} and ${fields.lost_to.value || fields.lost_from.value}. I was at ${places}.`;
    }, ""));
  }

  /** What the assistant may read: today, the desks it can ask, and the report. */
  getState() {
    const today = daysAgo(0);
    const { report, asked, checkedAt } = this.memory;
    const cardFor = host => (host in asked ? (asked[host] ? "visitor_said_yes" : "visitor_said_no") : "not_shown");
    return {
      today,
      today_readable: readableDay(today),
      yesterday: daysAgo(1),
      city: "Port Calder (fictional demo city)",
      desks: DESKS.map(({ host, name, tool, prefix, zones, hours, phone, page }) => ({
        desk: name, tool, item_letters: prefix, places: zones, hours, phone, page, card_for_this_report: cardFor(host),
      })),
      categories: CATEGORIES,
      report,
      desks_last_answered: checkedAt,
    };
  }

  /**
   * Save a new report from the visitor's words, then ask every desk on its route. A model
   * may search again only to answer a question about the same items. That sends nothing and
   * shows no new cards.
   */
  async search(args) {
    const made = reportFromWords(args);
    if (!made.ok) return made;
    const { report, result, at } = this.answered || {};
    if (Date.now() - at < FRESH_MS && JSON.stringify(report) === JSON.stringify(made.report)) {
      return { ...result, new_items: [], asked_before: true };
    }
    this.memory.save({ report: made.report, seen: [], checkedAt: null, asked: {} });
    this.board.reset(made.report);
    this.showReport();
    return this.askDesks();
  }

  /** Ask the same desks again, and tell what was not there the last time. */
  async checkAgain() {
    if (!this.memory.report) return { ok: false, reason: "There is no saved report. Ask the visitor what they lost." };
    return this.askDesks();
  }

  async askDesks() {
    const { report, seen } = this.memory;
    const answers = await this.calls.search(report);
    const found = answers.flatMap(answer => answer.matches || []).map(match => match.item_ref);
    const fresh = found.filter(ref => !seen.includes(ref));
    this.board.finishSearch(ref => Boolean(this.memory.checkedAt) && fresh.includes(ref));
    if (answers.some(answer => answer.status === "answered")) {
      this.memory.save({ seen: [...seen, ...fresh], checkedAt: new Date().toISOString() });
    }
    this.showReport();
    const result = { ok: true, report: describeReport(report), answers, new_items: fresh };
    this.answered = answers.every(answer => answer.status === "answered") ? { report, result, at: Date.now() } : null;
    return result;
  }

  /** A desk's window has closed: show the return if the owner booked one. */
  showClaim(desk, { booked, status }) {
    if (!booked) {
      this.board.setStatus(desk.host, "none", status);
      return;
    }
    const { request_id, label, pickup } = booked;
    this.board.showBooked(desk, booked);
    const others = this.memory.returns.filter(entry => entry.request_id !== request_id);
    this.memory.save({ returns: [{ request_id, label, pickup, desk: desk.name }, ...others] });
    this.showReturns();
  }

  showReport() {
    const { report, checkedAt } = this.memory;
    document.querySelector("#report-actions").hidden = !report;
    this.summary.textContent = !report
      ? "Tell the assistant what you lost, or use the form."
      : `${describeReport(report)}. ${checkedAt ? `Desks last asked ${readableTime(checkedAt)}.` : "The desks have not answered yet."} This browser remembers it, without your name or number.`;
  }

  showReturns() {
    const { returns } = this.memory;
    document.querySelector("#returns").hidden = !returns.length;
    document.querySelector("#receipt-list").replaceChildren(...returns.map(entry => {
      const row = el("li");
      row.append(el("strong", entry.request_id, "ref"), ` ${entry.label}, ${entry.desk}. ${entry.pickup}.`);
      return row;
    }));
  }
}

/** A moment on the visitor's own clock, such as "Wed, Dec 23, 17:02". */
function readableTime(at) {
  return new Date(at).toLocaleString("en", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** A button that makes this browser forget something. */
function forgetButton(label, forget) {
  const button = el("button", label, "plain");
  button.type = "button";
  button.addEventListener("click", forget);
  return button;
}

LostlinePage.page = new LostlinePage();
