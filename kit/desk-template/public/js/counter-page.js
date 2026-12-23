// The demo's open counter: a visitor plays the desk clerk and hands in an item, to see it
// turn up in a search later. A real desk would keep this page for its staff. Everything is
// picked from a list, so nobody can type into the desk.
import { CATEGORIES, COLOURS } from "./catalog.js";
import { DeskClient } from "./desk-client.js";
import { DESK } from "./desk-config.js";
import { el, fillSelect } from "./dom.js";

export class CounterPage {
  constructor() {
    this.form = document.querySelector("#hand-in-form");
    this.message = document.querySelector("#hand-in-message");
    const fields = this.form.elements;
    fillSelect(fields.category, CATEGORIES);
    fillSelect(fields.colour, COLOURS);
    fillSelect(fields.zone, DESK.zones);
    // Lostline links here with the visitor's own report filled in.
    for (const [name, value] of new URLSearchParams(location.search)) {
      if (fields[name]?.tagName === "SELECT") fields[name].value = value;
    }
    this.form.addEventListener("submit", event => {
      event.preventDefault();
      this.handIn();
    });
  }

  async start() {
    const { questions } = await this.refresh();
    this.form.elements.secret.append(...questions.map(({ id, question, answers }) => {
      const group = Object.assign(el("optgroup"), { label: question });
      group.append(...answers.map(answer => new Option(answer.text, `${id} ${answer.id}`)));
      return group;
    }));
  }

  async handIn() {
    const { category, colour, zone, secret } = this.form.elements;
    const [question, answer] = secret.value.split(" ");
    const result = await DeskClient.write("hand_in", { category: category.value, colour: colour.value, zone: zone.value, question, answer })
      .catch(error => ({ ok: false, reason: error.message }));
    this.message.className = result.ok ? "ok" : "field-error";
    this.message.textContent = result.ok
      ? `Handed in as ${result.item.item_ref}. Go back to the tab with Lostline and press "Check again". The desk will ask: "${result.question}" Your answer: ${secret.selectedOptions[0].text}.`
      : result.reason;
    await this.refresh();
  }

  /** Show what is at the counter now, and this visitor's own returns. */
  async refresh() {
    const counter = await DeskClient.read("counter");
    this.fill("#handed-in-list", counter.handed_in.map(item => `${item.label} (${item.item_ref}), found ${item.found_day}, ${item.zone}`), "Nothing yet.");
    this.fill("#returns-list", counter.your_returns.map(entry => `${entry.request_id}: ${entry.label} (${entry.item_ref}), ${entry.pickup}`), "You have not booked a return here.");
    return counter;
  }

  fill(selector, lines, empty) {
    document.querySelector(selector).replaceChildren(...(lines.length ? lines : [empty]).map(line => el("li", line)));
  }
}

await new CounterPage().start();
