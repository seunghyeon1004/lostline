// The desk's own page: search what the desk found, prove an item is yours, book its
// return. The same operations back the page's forms and the desk's assistant.
import { CATEGORIES, COLOURS, isoDay } from "./catalog.js";
import { DeskClient } from "./desk-client.js";
import { DESK } from "./desk-config.js";
import { ReturnForm } from "./return-form.js";

export class DeskPage {
  constructor(doc) {
    this.doc = doc;
    this.searchForm = doc.querySelector("#search-form");
    this.results = doc.querySelector("#search-results");
    this.verifyPanel = doc.querySelector("#verify-panel");
    this.verifyForm = doc.querySelector("#verify-form");
    this.verifyResult = doc.querySelector("#verify-result");
    this.returnPanel = doc.querySelector("#return-panel");
  }

  start() {
    this.fillSelect(this.searchForm.elements.category, CATEGORIES);
    this.fillSelect(this.searchForm.elements.colour, ["", ...COLOURS]);
    this.fillSelect(this.searchForm.elements.zone, ["", ...DESK.zones]);
    const today = isoDay(new Date());
    this.searchForm.elements.lost_from.value = today;
    this.searchForm.elements.lost_to.value = today;
    this.searchForm.addEventListener("submit", event => {
      event.preventDefault();
      this.onSearch();
    });
    this.verifyForm.addEventListener("submit", event => {
      event.preventDefault();
      this.onVerify();
    });
    // Lostline's "open the desk yourself" links prefill the search with query parameters.
    const params = new URLSearchParams(location.search);
    if (params.get("category") && CATEGORIES.includes(params.get("category"))) {
      this.searchForm.elements.category.value = params.get("category");
      if (COLOURS.includes(params.get("colour"))) this.searchForm.elements.colour.value = params.get("colour");
      if (params.get("from")) this.searchForm.elements.lost_from.value = params.get("from");
      if (params.get("to")) this.searchForm.elements.lost_to.value = params.get("to");
      this.onSearch();
    }
  }

  fillSelect(select, values) {
    for (const value of values) {
      const option = this.doc.createElement("option");
      option.value = value;
      option.textContent = value || "Any";
      select.append(option);
    }
  }

  async onSearch() {
    const f = this.searchForm.elements;
    const args = { category: f.category.value, lost_from: f.lost_from.value, lost_to: f.lost_to.value || f.lost_from.value };
    if (f.colour.value) args.colours = [f.colour.value];
    if (f.zone.value) args.zones = [f.zone.value];
    this.results.replaceChildren(this.line("p", "Searching…", "note"));
    let result;
    try {
      result = await DeskClient.call("search", args);
    } catch (error) {
      this.results.replaceChildren(this.line("p", `The desk could not be reached: ${error.message}`, "field-error"));
      return;
    }
    if (!result.ok) {
      this.results.replaceChildren(this.line("p", result.reason, "field-error"));
      return;
    }
    if (!result.matches.length) {
      this.results.replaceChildren(this.line("p", "Nothing found that matches. Items arrive during the day, so try again later, or call the desk.", "note"));
      return;
    }
    const list = this.doc.createElement("ul");
    list.className = "matches";
    for (const match of result.matches) {
      const item = this.doc.createElement("li");
      item.className = "match";
      item.append(
        this.line("strong", `${match.label}`),
        this.line("span", ` ${match.item_ref}`, "ref"),
        this.line("p", `Found ${match.found_day}, ${match.zone}`, "note"),
      );
      const claim = this.line("button", "This is mine", "secondary");
      claim.type = "button";
      claim.addEventListener("click", () => this.startVerify(match));
      item.append(claim);
      list.append(item);
    }
    this.results.replaceChildren(list, this.line("p", result.note, "note"));
  }

  startVerify(match) {
    this.verifyPanel.hidden = false;
    this.verifyForm.elements.item_ref.value = match.item_ref;
    this.doc.querySelector("#verify-question").textContent = match.question;
    this.verifyResult.replaceChildren();
    this.returnPanel.replaceChildren();
    this.verifyForm.elements.answer.value = "";
    this.verifyForm.elements.answer.focus();
  }

  async onVerify() {
    const args = { item_ref: this.verifyForm.elements.item_ref.value, answer: this.verifyForm.elements.answer.value };
    let result;
    try {
      result = await DeskClient.call("verify", args);
    } catch (error) {
      this.verifyResult.replaceChildren(this.line("p", `The desk could not be reached: ${error.message}`, "field-error"));
      return;
    }
    if (!result.ok) {
      this.verifyResult.replaceChildren(this.line("p", result.reason, "field-error"));
      return;
    }
    if (result.result !== "verified") {
      this.verifyResult.replaceChildren(this.line("p", result.note, "field-error"));
      return;
    }
    this.verifyResult.replaceChildren(this.line("p", "Verified. Book the return below.", "ok"));
    const outcome = await ReturnForm.open(this.returnPanel, { itemRef: result.item_ref, claimToken: result.claim_token });
    if (!outcome.ok && outcome.reason && !this.returnPanel.childElementCount) {
      this.returnPanel.replaceChildren(this.line("p", outcome.reason, "field-error"));
    }
  }

  line(tag, text, className = "") {
    const node = this.doc.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }
}

if (typeof window !== "undefined" && document.querySelector("#search-form")) {
  new DeskPage(document).start();
}
