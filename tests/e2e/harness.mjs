// What the browser scenarios share: a visitor with their own browser, and the steps they
// take. Every scenario runs against the real sites, their real servers and the real runtime.
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { MODEL } from "../../core/claude-chat.js";
import { DEMO_MODEL, reply } from "../../core/demo-model.js";
import { toSse } from "../../core/site-model.js";

export const ENV = process.env.LOSTLINE_ENV || "local";
export const ORIGINS = JSON.parse(await readFile(new URL("../../kit/origins.json", import.meta.url), "utf8"))[ENV];
export const SAM = "I lost my blue backpack yesterday between the airport and the stadium. I took the metro, Line 2.";
export const CONTACT = { name: "Sam Example", phone: "+1 555 0199 123", email: "sam@example.com" };

const COMPUTER = { viewport: { width: 1280, height: 900 } };
// A real phone's browser lays a page out for its narrow screen only if the page asks for it.
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/** The live desks show a new record to every copy of their server within about a second. */
export const settled = () => new Promise(resolve => setTimeout(resolve, ENV === "local" ? 0 : 2000));

/** One visitor: their own browser, and a record of every request and page error. */
export class Visitor {
  /**
   * :param t: The node:test context, which closes the browser at the end.
   * :param options: {name, phone, siteModel, prepare}. siteModel lets the sites ask the
   *   model they pay for. prepare(context) runs before the page opens.
   */
  static async arrive(t, { name = t.name, phone = false, siteModel = false, prepare } = {}) {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const context = await browser.newContext({ ...(phone ? PHONE : COMPUTER), userAgent: `Lostline test, ${name}` });
    // Every step is quick here, so a broken one should say so quickly.
    context.setDefaultTimeout(10_000);
    const visitor = new Visitor(context, phone);
    context.on("page", page => {
      page.on("pageerror", error => visitor.errors.push(error.message));
      page.on("console", message => message.type() === "error" && visitor.errors.push(message.text()));
    });
    context.on("request", request => visitor.requests.push({ url: request.url(), method: request.method(), body: request.postData() || "", headers: request.headers() }));
    // On this computer the sites have no key, so their own script answers. On the live sites
    // the model costs money and never says the same twice.
    if (ENV !== "local" && !siteModel) await answerWithScript(context);
    await prepare?.(context);
    visitor.page = await context.newPage();
    return visitor;
  }

  constructor(context, phone) {
    this.context = context;
    this.phone = phone;
    this.requests = [];
    this.errors = [];
  }

  async openLostline() {
    await this.page.goto(`${ORIGINS.lostline}/`);
    await this.page.waitForFunction(() => /^Ready/.test(document.querySelector("#assistant-status").textContent));
  }

  /** Send a message, and wait until it is in the chat and the agents have started. */
  async say(text) {
    const sent = this.page.locator("#ns-msgs .ns-msg.user");
    const before = await sent.count();
    await this.page.fill("#ns-input", text);
    await this.page.click("#ns-send");
    await sent.nth(before).waitFor();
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
    const [popup] = await Promise.all([this.context.waitForEvent("page"), this.page.click(".ns-action-window [data-d=open]")]);
    // A phone has no small windows: it opens a tab as wide as its screen.
    if (this.phone) await popup.setViewportSize(PHONE.viewport);
    await popup.waitForSelector("#return-answer");
    return popup;
  }

  /** Text the visitor can read on the page. */
  text(selector) {
    return this.page.locator(selector).innerText();
  }
}

/**
 * Answer the calls to a site's own model in the browser, by the script's rules.
 *
 * :param decide: decide(body, system) may return another reply.
 * :param writer: writer() gives the name of the model that the site says has answered.
 */
export async function answerWithScript(context, decide = () => null, writer = () => DEMO_MODEL) {
  const scripted = () => writer() !== MODEL;
  await context.route("**/api/ai/v1/models", route => route.fulfill({ json: { data: [{ id: writer(), scripted: scripted() }] } }));
  await context.route("**/api/ai/v1/chat/completions", route => {
    const body = route.request().postDataJSON();
    const headers = { "content-type": "text/event-stream", ...(scripted() && { "x-nsdeploy-llm-route": "mock" }) };
    return route.fulfill({ headers, body: toSse(decide(body, body.messages[0].content) || reply(body), writer()) });
  });
}

const ROUTER = "https://llm.e2e.invalid/v1";
export const KEY = "e2e-key-123456789";

/**
 * Give the visitor their own AI provider and key. The provider answers with the demo
 * model's rules, unless the scenario decides otherwise.
 *
 * :param decide: decide(body) returns {status} for a provider error, a reply to use
 *   instead, or nothing.
 */
export async function useOwnKey(context, decide = () => null) {
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "Retry-After" };
  await context.route(`${ROUTER}/**`, route => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.url().endsWith("/models")) return setTimeout(() => route.fulfill({ headers, json: { data: [{ id: "m1" }] } }), 200);
    const body = request.postDataJSON();
    const decided = decide(body);
    if (decided?.status) return route.fulfill({ status: decided.status, headers: { ...headers, "retry-after": "0" }, json: { error: { message: "Injected by the test", code: decided.status } } });
    return route.fulfill({ headers: { ...headers, "content-type": "text/event-stream" }, body: toSse(decided || reply(body), "m1") });
  });
  await saveKey(context, { router: ROUTER, key: KEY, model: "m1" });
}

/** Put a key in the browser's storage for Lostline's site, as its AI model settings do. */
export function saveKey(context, provider) {
  return context.addInitScript(({ provider, origin }) => {
    if (location.origin !== origin) return;
    const updatedAt = new Date().toISOString();
    localStorage.setItem("nsweb-byok-profiles-v1", JSON.stringify({ version: 1, selectedId: "e2e", updatedAt, profiles: [{ id: "e2e", name: "E2E", runner: false, updatedAt, ...provider }] }));
  }, { provider, origin: ORIGINS.lostline });
}

/** Answer an item's question in the desk's form, then book its return. pickup: which of the times. */
export async function claimIn(form, answer, pickup = 0) {
  await form.fill("#return-answer", answer);
  await form.click("button:has-text('Check my answer')");
  await form.waitForSelector("#return-name");
  await form.locator("[name=slot]").nth(pickup).check();
  for (const [field, value] of Object.entries(CONTACT)) await form.fill(`#return-${field}`, value);
  await form.click("button:has-text('Book this return')");
}
