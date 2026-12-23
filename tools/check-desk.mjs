// Checks a desk's site the way a caller such as Lostline uses it. Run it after you deploy
// your desk, with the desk's address:
//   node tools/check-desk.mjs https://harbour-ferry-lost.example
//
// It reads the desk's public files, tries its server from the outside, and then starts a
// Lostline on this computer that knows only this desk. In a real browser, that Lostline
// asks for every kind of item. Then it tries what must fail: a wrong answer, a return
// without a proof, and the claim window, which a desk opens only for callers it trusts.
//
// PASS means that the check saw it happen. What it could not try, it lists as NOT CHECKED.
// Takes about 15 seconds. A desk that works books nothing, and the wrong answer counts as
// one of your own three tries for that item. Exit code 1 when something is wrong.
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { CATEGORIES } from "../core/catalog.js";
import { readFacts } from "../kit/desk-facts.mjs";
import { makeLostline } from "../kit/make-lostline.mjs";
import { ROOT } from "../kit/site.mjs";
import { startSite } from "./dev-server.mjs";

const CALLER = "http://localhost:8790";
// What a search may show of an item. Its question belongs in the desk's own window.
const COARSE = ["item_ref", "label", "category", "colours", "found_on", "found_day", "zone"];
const NOBODY = { name: "Desk Check", phone: "+1 555 0100 000", email: "check@example.com" };

class DeskCheck {
  constructor(origin) {
    this.origin = origin;
    this.failed = 0;
    this.unchecked = 0;
  }

  say(ok, text, why = "") {
    if (!ok) this.failed += 1;
    console.log(`${ok ? "PASS" : "FAIL"} ${text}${ok || !why ? "" : `: ${why}`}`);
  }

  notChecked(text, why) {
    this.unchecked += 1;
    console.log(`NOT CHECKED ${text}: ${why}`);
  }

  async run() {
    this.desk = await readFacts(this.origin);
    this.say(true, `${this.desk.name} publishes its facts at ${this.origin}/desk-info.json`);
    const { protocol, hostname } = new URL(this.origin);
    if (!["localhost", "127.0.0.1"].includes(hostname)) this.say(protocol === "https:", "The site uses HTTPS", `its address starts with ${protocol}//`);
    const [, hasServer, item] = await Promise.all([this.checkFiles(), this.checkServer(), this.checkAsCaller()]);
    if (hasServer) await this.checkClaims(item);
  }

  /** The agentify-website skill's own check of a partner's public files. */
  async checkFiles() {
    const script = path.join(ROOT, "vendor/agentify/scripts/check_partner.mjs");
    const result = await promisify(execFile)(process.execPath, [script, `${this.origin}/${this.desk.network}`, "--origin", CALLER]).catch(error => error);
    this.say(!result.code, "Other sites can load its manifest, agent network and bridge", `\n${result.stdout}`);
  }

  /** Ask the desk's server without a browser: {status, headers, body}. */
  async ask(query, options = {}) {
    const reply = await fetch(`${this.origin}/api/desk${query}`, { signal: AbortSignal.timeout(15_000), ...options });
    return { status: reply.status, headers: reply.headers, body: await reply.json().catch(() => ({})) };
  }

  write(body) {
    return this.ask("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  /** :return: Whether this desk's server was made with this kit, so that it can be asked. */
  async checkServer() {
    const [info, crossSite, browse, file] = await Promise.all([
      this.ask("?op=info"),
      this.ask("?op=info", { headers: { "Sec-Fetch-Site": "cross-site" } }),
      this.ask("?op=search"),
      fetch(`${this.origin}/lib/inventory.js`, { signal: AbortSignal.timeout(15_000) }),
    ]);
    this.say(!file.ok || /html/.test(file.headers.get("content-type")), "Its list of items is not served as a file", "anyone can read /lib/inventory.js");
    if (info.status === 404) {
      this.notChecked("Its server", "there is no /api/desk, so it was not made with this kit");
      return false;
    }
    this.say(info.body.ok === true && info.body.desk === this.desk.name, "Its server answers its own pages with this desk's facts", `HTTP ${info.status}, ${info.body.desk || "no name"}`);
    this.say(crossSite.status === 403 && !info.headers.has("access-control-allow-origin"), "Its server refuses other sites", `HTTP ${crossSite.status}`);
    this.say(browse.body.ok === false, "Nobody can list its items: a search needs a kind of item and a day", `HTTP ${browse.status}`);
    return true;
  }

  /** Try to claim an item without being its owner. */
  async checkClaims(item) {
    const unknown = await this.write({ op: "verify", item_ref: `${this.desk.prefix}-NONE`, answer: "x" });
    if (unknown.status === 503) return this.say(false, "It can check an owner's answer", "set DESK_SECRET on your host, then deploy again");
    this.say(unknown.body.ok === false && unknown.body.field === "item_ref", "It knows which items it has", `HTTP ${unknown.status} for an item that does not exist`);
    if (!item) return this.notChecked("A wrong answer and a return without a proof", "the desk has no item from the last 30 days");
    const wrong = await this.write({ op: "verify", item_ref: item, answer: "nothing special" });
    this.say(["not_verified", "locked"].includes(wrong.body.result) && !wrong.body.claim_token, "It refuses a wrong answer", `HTTP ${wrong.status}, ${wrong.body.result || "no result"}`);
    const forged = await this.write({ op: "return", item_ref: item, claim_token: "AAAA-AAAA-AAAA", slot: "any", contact: NOBODY });
    this.say(forged.body.ok === false && forged.body.field === "claim_token", "It books no return without a proof", `HTTP ${forged.status}, it answered ${JSON.stringify(forged.body).slice(0, 120)}`);
  }

  /** :return: The reference of an item the search found, or undefined. */
  async checkAsCaller() {
    const { desk } = this;
    const outDir = await mkdtemp(path.join(tmpdir(), "lostline-check-"));
    const dir = await makeLostline({ config: { desks: [desk] }, origins: { lostline: CALLER, [desk.id]: this.origin }, outDir });
    const server = await startSite({ dir, port: Number(new URL(CALLER).port) });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(20_000);
      await page.goto(CALLER);
      await page.waitForFunction(() => /^Ready/.test(document.querySelector("#assistant-status").textContent));
      const found = await this.searchAll(page);
      if (found) await this.checkBridge(page, found[0]?.item_ref || `${desk.prefix}-NONE`);
      return found?.[0]?.item_ref;
    } finally {
      await browser.close();
      server.close();
      await rm(outDir, { recursive: true, force: true });
    }
  }

  /** Ask the desk's agent for every kind of item. Returns the matches, or null. */
  async searchAll(page) {
    const found = [];
    let used = 0;
    for (const category of CATEGORIES) {
      await page.fill("#ns-input", `I lost my ${category} in the last 30 days, on the ${this.desk.match_words[0]}`);
      await page.click("#ns-send");
      if (category === CATEGORIES[0]) await page.click(".ns-consent [data-d=always]");
      await page.waitForSelector('.ns-inputbar[data-turn-active="false"]');
      const result = await page.evaluate(async host => {
        const { LostlinePage } = await import("/js/lostline-page.js");
        return LostlinePage.page.calls.searches.get(host);
      }, new URL(this.origin).host);
      if (!result?.matches) {
        this.say(false, "Its agent searches when Lostline asks", `for "${category}" it gave no result. ${await page.locator("#trace-list li").first().innerText()}`);
        return null;
      }
      found.push(...result.matches);
      used += await page.locator(".match").count();
    }
    this.say(true, `Its agent answered all ${CATEGORIES.length} searches, with ${found.length} matches`);
    const extra = [...new Set(found.flatMap(match => Object.keys(match)))].filter(field => !COARSE.includes(field));
    this.say(!extra.length, "A search shows only coarse facts", `this one also shows ${extra.join(", ")}`);
    this.say(used === found.length, "Every match is in the form that Lostline takes over", `Lostline left out ${found.length - used} of ${found.length}`);
    return found;
  }

  /** Call the desk's bridge directly, from a site that the desk does not trust. */
  async checkBridge(page, item) {
    const manifest = await fetch(`${this.origin}/agent-manifest.json`).then(reply => reply.json());
    const { shared, refusal } = await page.evaluate(async ({ url, item }) => {
      const { ActionBridgeClient } = await import("/runtime/action-transport.js");
      const bridge = new ActionBridgeClient(url);
      await bridge.connect();
      const shared = (await bridge.request("catalog")).map(({ name }) => name);
      const claim = { name: "claim_item", args: { item_ref: item }, requestId: crypto.randomUUID(), slyData: {} };
      const refusal = await bridge.request("execute", claim).then(() => "", error => error.message);
      bridge.dispose();
      return { shared, refusal };
    }, { url: new URL(manifest.actions.bridge, `${this.origin}/`).href, item });
    this.say(!shared.includes("claim_item") && /not exposed/.test(refusal), "Its claim window stays closed for a caller it does not trust", "bridge/claim-window.js opens it for every site");
  }
}

const address = process.argv[2];
if (!URL.canParse(address)) throw new Error("Give the desk's address, such as https://harbour-ferry-lost.example");
const check = new DeskCheck(new URL(address).origin);
await check.run().catch(error => check.say(false, "The check ran to its end", error.message));
const open = check.unchecked ? " It could not check everything: see NOT CHECKED." : "";
console.log(check.failed ? `\n${check.failed} to fix.${open}` : open ? `\nNothing wrong so far.${open}` : "\nThis desk is ready. Ask a caller, such as Lostline, to add its address.");
process.exit(check.failed ? 1 : 0);
