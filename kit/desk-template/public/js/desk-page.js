// The desk's own page: search what the desk found, then claim an item in the desk's form.
import { CATEGORIES, COLOURS, daysAgo } from "./catalog.js";
import { ClaimForm } from "./claim-form.js";
import { DeskClient } from "./desk-client.js";
import { DESK } from "./desk-config.js";
import { el, fillSelect } from "./dom.js";

export class DeskPage {
  static page = null;

  constructor() {
    this.form = document.querySelector("#search-form");
    this.results = document.querySelector("#search-results");
    this.claimPanel = document.querySelector("#claim-panel");
    const fields = this.form.elements;
    fillSelect(fields.category, CATEGORIES);
    fillSelect(fields.colour, ["", ...COLOURS]);
    fillSelect(fields.zone, ["", ...DESK.zones]);
    fields.lost_from.value = daysAgo(3);
    fields.lost_to.value = daysAgo(0);
    this.form.addEventListener("submit", event => {
      event.preventDefault();
      this.search();
    });
  }

  /** Follow a link from Lostline or the claim window: a filled-in search, or one item. */
  openLink(params) {
    // The form itself says so when the desk does not have that item.
    if (params.get("claim")) ClaimForm.open(this.claimPanel, { itemRef: params.get("claim") });
    if (!CATEGORIES.includes(params.get("category"))) return;
    for (const field of ["category", "colour", "lost_from", "lost_to"]) {
      if (params.get(field)) this.form.elements[field].value = params.get(field);
    }
    this.search();
  }

  async search() {
    const { category, colour, zone, lost_from: from, lost_to: to } = this.form.elements;
    this.results.replaceChildren(el("p", "Searching…", "note"));
    let result;
    try {
      result = await DeskClient.read("search", {
        category: category.value,
        colours: colour.value || [],
        zones: zone.value || [],
        lost_from: from.value,
        lost_to: to.value || from.value,
      });
    } catch (error) {
      result = { ok: false, reason: `The desk could not be reached: ${error.message}` };
    }
    if (!result.ok) {
      this.results.replaceChildren(el("p", result.reason, "field-error"));
      return;
    }
    const list = el("ul", "", "matches");
    list.append(...result.matches.map(match => this.matchRow(match)));
    this.results.replaceChildren(list, el("p", result.note, "note"));
  }

  matchRow(match) {
    const claim = el("button", "This is mine", "secondary");
    claim.type = "button";
    claim.addEventListener("click", () => this.openClaim(match.item_ref));
    const row = el("li", "", "match");
    row.append(el("strong", match.label), el("span", match.item_ref, "ref"), el("p", `Found ${match.found_day}, ${match.zone}`, "note"), claim);
    return row;
  }

  /**
   * Open the claim form for an item. The owner does the rest there.
   *
   * :return: What the desk's assistant may know: that the form is open, or why it is not.
   */
  async openClaim(itemRef) {
    const item = await DeskClient.read("item", { item_ref: itemRef });
    if (!item.ok) return item;
    ClaimForm.open(this.claimPanel, { itemRef: item.item_ref });
    this.claimPanel.scrollIntoView({ block: "center" });
    return { ok: true, status: "form_open", item_ref: item.item_ref, label: item.label };
  }
}

DeskPage.page = new DeskPage();
DeskPage.page.openLink(new URLSearchParams(location.search));
