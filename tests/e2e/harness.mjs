// What the browser scenarios share: a visitor with their own browser, and the steps they
// take. Every scenario runs against the real sites, their real servers and the real runtime.
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

export const ENV = process.env.LOSTLINE_ENV || "local";
export const ORIGINS = JSON.parse(await readFile(new URL("../../kit/origins.json", import.meta.url), "utf8"))[ENV];
export const SAM = "I lost my blue backpack yesterday between the airport and the stadium. I took the metro, Line 2.";
export const CONTACT = { name: "Sam Example", phone: "+1 555 0199 123", email: "sam@example.com" };

/** One visitor: their own browser, and a record of every request and page error. */
export class Visitor {
  /**
   * :param t: The node:test context, which closes the browser at the end.
   * :param options: {name, viewport, prepare}. prepare(context) runs before the page opens.
   */
  static async arrive(t, { name = t.name, viewport = { width: 1280, height: 900 }, prepare } = {}) {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport, userAgent: `Lostline test, ${name}` });
    const visitor = new Visitor(context);
    context.on("page", page => {
      page.on("pageerror", error => visitor.errors.push(error.message));
      page.on("console", message => message.type() === "error" && visitor.errors.push(message.text()));
    });
    context.on("request", request => visitor.requests.push({ url: request.url(), method: request.method(), body: request.postData() || "", headers: request.headers() }));
    await prepare?.(context);
    visitor.page = await context.newPage();
    return visitor;
  }

  constructor(context) {
    this.context = context;
    this.requests = [];
    this.errors = [];
  }

  async openLostline() {
    await this.page.goto(`${ORIGINS.lostline}/`);
    await this.page.waitForFunction(() => /^Ready/.test(document.querySelector("#assistant-status").textContent));
  }

  async say(text) {
    await this.page.fill("#ns-input", text);
    await this.page.click("#ns-send");
  }

  /** Answer the consent cards one by one, such as ["allow", "decline"]. */
  async answerCards(decisions) {
    for (const decision of decisions) {
      await this.page.click(`.ns-consent:not(.ns-action-window) [data-d=${decision}]`);
    }
  }

  /** Wait for the agents to finish and return the chat's last answer. */
  async lastAnswer() {
    await this.page.waitForSelector('.ns-inputbar[data-turn-active="false"]');
    return this.page.locator("#ns-msgs .ns-msg.bot").last().innerText();
  }

  /** Press "Claim this" on an item, allow the contact and open the desk's own window. */
  async openClaimWindow(itemRef) {
    await this.page.click(`.match[data-item="${itemRef}"] button`);
    await this.answerCards(["allow"]);
    const opened = this.context.waitForEvent("page");
    await this.page.click(".ns-action-window [data-d=open]");
    const popup = await opened;
    await popup.waitForSelector("#return-answer");
    return popup;
  }

  /** Text the visitor can read on the page. */
  text(selector) {
    return this.page.locator(selector).innerText();
  }
}

/** Answer an item's question in the desk's form, then book its return. */
export async function claimIn(form, answer, contact = CONTACT) {
  await form.fill("#return-answer", answer);
  await form.click("button:has-text('Check my answer')");
  await form.waitForSelector("#return-name");
  for (const [field, value] of Object.entries(contact)) await form.fill(`#return-${field}`, value);
  await form.click("button:has-text('Book this return')");
}
