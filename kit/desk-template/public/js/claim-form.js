// The claim form: the only place where an owner answers an item's question and types their
// contact details. It runs on this desk's own origin, either in the desk's page or in the
// window that opens when another site's assistant asks this desk to hand an item back.
// What the owner types goes straight to this desk's server. The assistant that asked gets
// the request number and the pickup, or the reason why nothing was booked.
import { DeskClient } from "./desk-client.js";
import { DESK } from "./desk-config.js";
import { el } from "./dom.js";

const WARNING_MS = 45_000;
const CONTACT = [
  { name: "name", label: "Full name (as on your photo ID)", autocomplete: "name", maxLength: 80, required: true },
  { name: "phone", label: "Phone", type: "tel", autocomplete: "tel", maxLength: 20, required: true },
  { name: "email", label: "Email (optional)", type: "email", autocomplete: "email", maxLength: 120 },
  { name: "address", label: "Delivery address", autocomplete: "street-address", maxLength: 160 },
];

export class ClaimForm {
  /**
   * Show the form for one item and wait for the owner.
   *
   * :param container: The element to show it in.
   * :param options: {itemRef, callerHost, limitMs}. A window opened for another site has a
   *   callerHost and a time limit. The desk's own page has neither.
   * :return: A promise of {ok: true, ...receipt} or {ok: false, reason, problem}. The problem
   *   is a code, if there is one for it, that another site can put into its own words.
   */
  static open(container, options) {
    return new Promise(resolve => new ClaimForm(container, options, resolve).start());
  }

  constructor(container, { itemRef, callerHost = null, limitMs = 0 }, resolve) {
    Object.assign(this, { itemRef, callerHost, limitMs, resolve, sending: false, ended: false });
    this.title = el(callerHost ? "h1" : "h2", "Opening the claim form…");
    this.title.id = "claim-title";
    this.body = el("div");
    this.box = el("section", "", "claim-form");
    this.box.setAttribute("aria-labelledby", "claim-title");
    this.box.append(this.title, this.body);
    container.replaceChildren(this.box);
  }

  async start() {
    if (this.callerHost) {
      this.title.before(el("p", `The assistant on ${this.callerHost} asked us to hand an item back to you. Answer here, not in the chat: that site learns only your request number and pickup.`, "note"));
      this.showTimeLimit();
    }
    let item;
    try {
      item = await DeskClient.read("item", { item_ref: this.itemRef });
    } catch (error) {
      item = { ok: false, reason: `The desk did not answer (${error.message}). Please try again.` };
    }
    if (!item.ok) return this.stop("We cannot open this claim", item.reason);
    this.item = item;
    this.itemRef = item.item_ref;
    this.askQuestion();
  }

  askQuestion(problem = "") {
    const answer = textRow({ name: "answer", label: this.item.question, autocomplete: "off", maxLength: 200, required: true });
    const form = this.form("Check my answer", [
      el("p", `${this.item.label} (${this.item.item_ref}), found ${this.item.found_day}, ${this.item.zone}.`),
      answer.row,
      el("p", "Answer in a few words, with a colour or material if it has one. After 3 wrong answers the item is locked for 15 minutes.", "note"),
    ]);
    this.show("Is this yours?", form, async () => {
      const result = await DeskClient.write("verify", { item_ref: this.itemRef, answer: answer.input.value });
      if (result.result === "verified") return this.arrangeReturn(result);
      if (result.result === "locked") return this.stop("This item is locked", result.note, "locked");
      answer.fail(result.note || result.reason);
    });
    if (problem) answer.fail(problem);
  }

  arrangeReturn({ claim_token: token, pickup_options: options }) {
    const slots = el("fieldset");
    slots.append(el("legend", "Pickup"), ...options.map(slotRow));
    const rows = CONTACT.map(textRow);
    const details = el("fieldset");
    details.append(el("legend", "Your details, for this desk only"), ...rows.map(entry => entry.row));
    const form = this.form("Book this return", [slots, details]);
    const values = () => Object.fromEntries(new FormData(form));
    const showAddress = () => { rows.at(-1).row.hidden = values().slot !== "courier"; };
    slots.addEventListener("change", showAddress);
    showAddress();
    this.show("It is yours. Book its return", form, async () => {
      const { slot, ...contact } = values();
      let result;
      try {
        result = await DeskClient.write("return", { item_ref: this.itemRef, claim_token: token, slot, contact });
      } catch (error) {
        // The desk may have booked it before the answer was lost, so nothing is sent again.
        return this.stop("We do not know if this was booked", `The desk did not answer (${error.message}). Before you try again, call ${DESK.phone} and give the reference ${this.itemRef}.`, "unsure");
      }
      if (result.ok) return this.showReceipt(result);
      if (result.field === "claim_token") return this.askQuestion(result.reason);
      const row = rows.find(entry => entry.input.name === result.field);
      if (!row) return this.stop("Nothing was booked", result.reason);
      row.fail(result.reason);
    });
    // The heading, not the first field: on a phone that field is below the pickup times.
    this.title.tabIndex = -1;
    this.title.focus();
  }

  showReceipt({ receipt, already_booked: again }) {
    const facts = el("dl", "", "summary");
    for (const [name, value] of [["Item", `${receipt.label} (${receipt.item_ref})`], ["Pickup", receipt.pickup], ["Bring", receipt.bring]]) {
      facts.append(el("dt", name), el("dd", value));
    }
    const box = el("div", "", "receipt");
    box.append(el("p", "Your request number"), el("p", receipt.request_id, "code"), facts);
    this.title.textContent = again ? "You have already booked this return" : "Return booked";
    this.body.replaceChildren(box);
    this.finish({ ok: true, ...receipt });
  }

  /** Say why the claim cannot go on, here and to the assistant that asked. */
  stop(title, reason, problem) {
    this.title.textContent = title;
    this.body.replaceChildren(el("p", reason));
    this.finish({ ok: false, reason, problem });
  }

  /** Hand over the outcome. Only the first one counts. */
  finish(outcome) {
    this.ended = true;
    this.timeLimit?.remove();
    this.resolve(outcome);
  }

  form(submitLabel, nodes) {
    const form = el("form");
    form.noValidate = true;
    const cancel = el("button", "Cancel", "secondary");
    cancel.type = "button";
    cancel.addEventListener("click", () => {
      if (this.sending) return;
      this.box.remove();
      this.finish({ ok: false, reason: "The desk's form was closed. Nothing was booked.", problem: "closed" });
    });
    const actions = el("div", "", "actions");
    actions.append(el("button", submitLabel), cancel);
    form.append(...nodes, actions);
    return form;
  }

  /** Show one step. Its button works once at a time, and a failed request says so. */
  show(title, form, submit) {
    this.title.textContent = title;
    this.body.replaceChildren(form);
    form.querySelector("input:not([type=radio])").focus();
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (this.sending || this.ended) return;
      this.sending = true;
      for (const line of form.querySelectorAll(".field-error")) line.hidden = true;
      try {
        await submit();
      } catch (error) {
        this.stop("The desk did not answer", `${error.message} Nothing was booked. Please try again.`);
      } finally {
        this.sending = false;
      }
    });
  }

  /**
   * Another site stops waiting for this window after 3 minutes and would then not know the
   * outcome. So the window ends a little earlier, and offers this desk's own page instead.
   */
  showTimeLimit() {
    const page = `${DESK.origin}/?claim=${encodeURIComponent(this.itemRef)}`;
    const link = el("a", "Continue on our own page");
    Object.assign(link, { href: page, target: "_blank", rel: "noopener" });
    link.addEventListener("click", () => {
      // The new tab must open before the caller closes this window.
      setTimeout(() => this.ended || this.finish({ ok: false, reason: `The claim goes on in the desk's own page instead: ${page}`, problem: "own_page" }), 500);
    });
    const text = el("span", "This window stays open for 3 minutes. Need longer? ");
    this.timeLimit = el("p", "", "note");
    this.timeLimit.setAttribute("role", "status");
    this.timeLimit.append(text, link);
    this.box.append(this.timeLimit);
    setTimeout(() => { text.textContent = "This window closes in 45 seconds. Need longer? "; }, this.limitMs - WARNING_MS);
    setTimeout(() => {
      if (this.ended || this.sending) return;
      this.stop("This window has run out of time", `Time ran out in the desk's window, so nothing was booked. There is no time limit on the desk's own page: ${page}`, "time_over");
    }, this.limitMs);
  }
}

/** A labelled text field with its own error line. */
function textRow({ label, ...attributes }) {
  const id = `return-${attributes.name}`;
  const input = Object.assign(el("input"), { type: "text", id, ...attributes });
  const error = el("p", "", "field-error");
  error.id = `${id}-error`;
  error.hidden = true;
  input.setAttribute("aria-describedby", error.id);
  const caption = el("label", label);
  caption.htmlFor = id;
  const row = el("div", "", "field");
  row.append(caption, input, error);
  return {
    row,
    input,
    fail(reason) {
      error.textContent = reason;
      error.hidden = false;
      input.setAttribute("aria-invalid", "true");
      input.focus();
    },
  };
}

function slotRow(slot, index) {
  const id = `slot-${index}`;
  const input = Object.assign(el("input"), { type: "radio", name: "slot", id, value: slot.id, checked: index === 0 });
  const label = el("label", slot.label);
  label.htmlFor = id;
  const row = el("div", "", "choice-row");
  row.append(input, label);
  return row;
}
