// The desks on the visitor's route, each with what its own server answered.
import { messageButton } from "./assistant.js";
import { el } from "./dom.js";
import { DESKS } from "./lostline-config.js";

export class Board {
  constructor(list) {
    this.list = list;
    this.cards = new Map(DESKS.map(desk => {
      const card = el("li", "", "desk");
      card.dataset.host = desk.host;
      card.dataset.icon = desk.icon;
      card.style.setProperty("--operator", desk.theme);
      const parts = { card, status: el("span", "", "status"), body: el("div", "", "desk-body"), link: el("a", "", "desk-link") };
      parts.link.append(el("strong", desk.operator), " ", el("span", desk.host, "host"), el("span", " (opens in a new tab)", "visually-hidden"));
      Object.assign(parts.link, { target: "_blank", rel: "noopener" });
      const head = el("div", "", "desk-head");
      head.append(parts.link, parts.status);
      card.append(el("span", "", "stop"), head, parts.body);
      list.append(card);
      return [desk.host, parts];
    }));
    this.reset(null);
  }

  setStatus(host, state, text) {
    const parts = this.cards.get(host);
    if (!parts) return;
    parts.status.dataset.state = state;
    parts.status.textContent = text;
  }

  /** The references of the items on the page. */
  get items() {
    return [...this.list.querySelectorAll(".match")].map(row => row.dataset.item);
  }

  /** Start over for a new report, or for none. */
  reset(report) {
    this.report = report;
    this.newItems = new Set();
    for (const desk of DESKS) {
      const { card, body, link } = this.cards.get(desk.host);
      const onRoute = !report || report.route.includes(desk.key);
      card.classList.toggle("off-route", !onRoute);
      this.setStatus(desk.host, "idle", onRoute ? "Not asked yet" : "Not on your route");
      body.replaceChildren();
      link.href = report ? pageFor(desk, "", { category: report.category, colour: report.colours[0], lost_from: report.lost_from, lost_to: report.lost_to }) : desk.page;
    }
  }

  /**
   * Show what a desk found.
   *
   * :param matches: The checked matches.
   * :param words: What the desk's agent said, shown as plain text for anyone curious.
   */
  showMatches(desk, matches, words) {
    this.setStatus(desk.host, matches.length ? "found" : "none", matches.length ? `${matches.length} that fit${matches.length === 1 ? "s" : ""}` : "Nothing yet");
    const said = el("details", "", "desk-words");
    said.append(el("summary", "Desk reply"), el("p", words));
    const { body } = this.cards.get(desk.host);
    if (matches.length) {
      const list = el("ul", "", "matches");
      list.append(...matches.map(match => this.matchRow(match)));
      body.replaceChildren(list, said);
      return;
    }
    const demo = el("a", "play this desk's clerk and hand one in");
    Object.assign(demo, { target: "_blank", rel: "noopener", href: pageFor(desk, "counter.html", { category: this.report.category, colour: this.report.colours[0] }) });
    const hint = el("p", "", "note");
    hint.append("Items can arrive later. To try it, ", demo, ', then press "Check again".');
    body.replaceChildren(hint, said);
  }

  matchRow(match) {
    const row = el("li", "", "match");
    row.dataset.item = match.item_ref;
    const title = el("strong", match.label);
    const description = el("div", "", "description");
    description.append(title, el("span", match.item_ref, "ref"), el("p", `Found ${match.found_day}, ${match.zone}`, "note"));
    // Several desks may have something like it. The one found where it was lost stands out.
    const claim = messageButton("Claim this", `Claim ${match.item_ref}`, this.report.zones.includes(match.zone) ? "" : "secondary");
    claim.setAttribute("aria-label", `Claim this item, ${match.label} (${match.item_ref})`);
    row.append(description, claim);
    return row;
  }

  /**
   * Every desk has answered. The only match needs no comparing, so it stands out.
   *
   * :param isNew: isNew(ref) tells whether an item was not there the last time.
   */
  finishSearch(isNew) {
    const rows = [...this.list.querySelectorAll(".match")];
    for (const row of rows) {
      if (isNew(row.dataset.item)) row.querySelector("strong").after(el("span", "New", "new"));
      if (rows.length === 1) row.querySelector("button").classList.remove("secondary");
    }
  }

  showBooked(desk, receipt) {
    this.setStatus(desk.host, "booked", "Return booked");
    const row = this.cards.get(desk.host).body.querySelector(`.match[data-item="${receipt.item_ref}"]`);
    row?.querySelector("button").replaceWith(el("p", `Booked as ${receipt.request_id}. ${receipt.pickup}.`, "ok"));
  }
}

function pageFor(desk, path, params) {
  const url = new URL(path, desk.page);
  for (const [name, value] of Object.entries(params)) {
    if (value) url.searchParams.set(name, value);
  }
  return url.href;
}
