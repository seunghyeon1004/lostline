// The return form: the only place where an owner types their name, phone, email and
// address. It runs on the desk's own origin, either in the desk's page or in the window
// that opens when another site's assistant asks this desk to book a return. Whatever the
// owner types goes straight to this desk's server. The calling assistant gets back only
// the request id and the pickup, never the details.
import { DeskClient } from "./desk-client.js";
import { DESK } from "./desk-config.js";

export class ReturnForm {
  static FIELDS = [
    { name: "name", label: "Full name (as on your photo ID)", type: "text", autocomplete: "name", maxLength: 80, required: true },
    { name: "phone", label: "Phone", type: "tel", autocomplete: "tel", maxLength: 20, required: true },
    { name: "email", label: "Email (optional)", type: "email", autocomplete: "email", maxLength: 120, required: false },
    { name: "address", label: "Delivery address (courier only)", type: "text", autocomplete: "street-address", maxLength: 160, required: false, courierOnly: true },
  ];

  /**
   * Check the request with the desk, then show the form and wait for the owner.
   *
   * :param container: The element to render into.
   * :param options: {itemRef, claimToken, callerHost} (callerHost is null on the desk's page).
   * :return: A promise of {ok: true, request_id, ...} or {ok: false, reason}.
   */
  static async open(container, { itemRef, claimToken, callerHost = null }) {
    const check = await DeskClient.call("check_return", { item_ref: itemRef, claim_token: claimToken });
    if (!check.ok) {
      return { ok: false, reason: check.reason, field: check.field };
    }
    return new Promise(resolve => ReturnForm.render(container, { check, itemRef, claimToken, callerHost, resolve }));
  }

  static render(container, state) {
    state.done = false;
    const box = el("section", "", "panel return-form");
    box.setAttribute("aria-labelledby", "return-title");
    const title = el("h2", "Book the return of your item");
    title.id = "return-title";
    box.append(title);
    if (state.callerHost) {
      box.append(el("p", `The assistant on ${state.callerHost} asked ${DESK.name} to book this return for you. Type your details here, not in the chat. That chat gets only the request number and the pickup time, never your details.`, "note"));
    } else {
      box.append(el("p", "Your details go only to this desk, to hand the item to the right person.", "note"));
    }
    const summary = el("dl", "", "summary");
    summary.append(el("dt", "Item"), el("dd", `${state.check.label} (${state.check.item_ref})`));
    summary.append(el("dt", "Desk"), el("dd", `${DESK.name}, ${DESK.location}`));
    box.append(summary);

    const form = el("form", "");
    form.noValidate = true;
    const slots = el("fieldset", "");
    slots.append(el("legend", "Pickup"));
    state.check.pickup_options.forEach((slot, index) => {
      const id = `slot-${index}`;
      const row = el("div", "", "choice-row");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "slot";
      input.id = id;
      input.value = slot.id;
      input.checked = index === 0;
      input.addEventListener("change", () => ReturnForm.toggleAddress(form));
      const label = el("label", slot.label);
      label.htmlFor = id;
      row.append(input, label);
      slots.append(row);
    });
    form.append(slots);
    const details = el("fieldset", "");
    details.append(el("legend", "Your details"));
    for (const field of ReturnForm.FIELDS) {
      const wrap = el("div", "", field.courierOnly ? "field courier-only" : "field");
      const id = `return-${field.name}`;
      const label = el("label", field.label);
      label.htmlFor = id;
      const input = document.createElement("input");
      Object.assign(input, { id, name: field.name, type: field.type, autocomplete: field.autocomplete, maxLength: field.maxLength, required: field.required });
      const error = el("p", "", "field-error");
      error.id = `${id}-error`;
      error.hidden = true;
      input.setAttribute("aria-describedby", error.id);
      wrap.append(label, input, error);
      details.append(wrap);
    }
    form.append(details);
    const formError = el("p", "", "field-error");
    formError.setAttribute("role", "alert");
    formError.hidden = true;
    const actions = el("div", "", "actions");
    const book = el("button", "Book this return");
    book.type = "submit";
    const cancel = el("button", "Cancel", "secondary");
    cancel.type = "button";
    actions.append(book, cancel);
    form.append(formError, actions);
    box.append(form);
    container.replaceChildren(box);
    ReturnForm.toggleAddress(form);
    form.addEventListener("submit", event => {
      event.preventDefault();
      ReturnForm.submit(form, formError, box, state);
    });
    cancel.addEventListener("click", () => {
      if (state.done) return;
      state.done = true;
      box.replaceChildren(el("h2", "Nothing was booked"), el("p", "You cancelled. The item stays at the desk until its holding period ends."));
      state.resolve({ ok: false, reason: "The owner cancelled in the desk's return window. Nothing was booked." });
    });
    form.elements.name.focus();
  }

  static toggleAddress(form) {
    const courier = form.elements.slot && [...form.querySelectorAll("input[name=slot]")].some(r => r.checked && r.value === "courier");
    for (const wrap of form.querySelectorAll(".courier-only")) {
      wrap.hidden = !courier;
    }
  }

  static async submit(form, formError, box, state) {
    if (state.done) return;
    for (const p of form.querySelectorAll(".field-error")) {
      p.hidden = true;
      p.textContent = "";
    }
    const slot = [...form.querySelectorAll("input[name=slot]")].find(r => r.checked)?.value;
    const contact = {};
    for (const field of ReturnForm.FIELDS) {
      contact[field.name] = form.elements[field.name].value;
    }
    let result;
    try {
      result = await DeskClient.call("return", { item_ref: state.itemRef, claim_token: state.claimToken, slot, contact });
    } catch (error) {
      // The request may or may not have reached the desk. Never retry by itself.
      state.done = true;
      box.replaceChildren(el("h2", "Outcome unknown"), el("p", `We could not hear back from the desk (${error.message}). Your request may have been booked. Call ${DESK.phone} and give item ${state.itemRef} before trying again.`));
      state.resolve({ ok: false, outcome: "unknown", reason: `Outcome unknown: the desk did not answer. The request may have been booked. Do not retry; the owner should call ${DESK.phone} with item ${state.itemRef}.` });
      return;
    }
    if (!result.ok) {
      const target = form.querySelector(`#return-${result.field}-error`) || formError;
      target.textContent = result.reason;
      target.hidden = false;
      form.elements[result.field]?.focus?.();
      return;
    }
    state.done = true;
    const r = result.receipt;
    const done = el("section", "", "receipt");
    done.append(el("h2", "Return booked"), el("p", "Your request number is"), el("p", r.request_id, "code"));
    const list = el("dl", "", "summary");
    list.append(el("dt", "Item"), el("dd", `${r.label} (${r.item_ref})`), el("dt", "Pickup"), el("dd", r.pickup), el("dt", "Bring"), el("dd", r.bring));
    done.append(list);
    if (state.callerHost) {
      done.append(el("p", `You can close this window. The chat on ${state.callerHost} shows the request number too.`, "note"));
    }
    box.replaceChildren(done);
    state.resolve({
      ok: true,
      request_id: r.request_id,
      item_ref: r.item_ref,
      label: r.label,
      pickup: r.pickup,
      desk: r.desk,
      bring: r.bring,
      note: "Booked. The owner typed their details in the desk's own window; they were not shared with any assistant.",
    });
  }
}

function el(tag, text, className = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
