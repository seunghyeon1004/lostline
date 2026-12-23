// Checks a desk's site the way a caller such as Lostline uses it. Run it after you deploy
// your desk, with the desk's address:
//   node tools/check-desk.mjs https://harbour-ferry-lost.example
//
// It reads the desk's public files, tries its server from the outside, and then starts a
// Lostline on this computer that knows only this desk. In a real browser, that Lostline
// asks for every kind of item and tries to claim one. A desk opens its claim window only
// for the callers it trusts, and this Lostline is not one of them.
// Takes about 15 seconds and books nothing. Exit code 1 when something is wrong.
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

class DeskCheck {
  constructor(origin) {
    this.origin = origin;
    this.failed = 0;
  }

  say(ok, text) {
    if (!ok) this.failed += 1;
    console.log(`${ok ? "PASS" : "FAIL"} ${text}`);
  }

  async run() {
    this.desk = await readFacts(this.origin);
    this.say(true, `${this.desk.name} publishes its facts at ${this.origin}/desk-info.json`);
    this.say(this.origin.startsWith("https://") || /\/\/(localhost|127\.0\.0\.1)(:|$)/.test(this.origin), "The site uses HTTPS");
    await Promise.all([this.checkFiles(), this.checkServer(), this.checkAsCaller()]);
    return this.failed;
  }

  /** The agentify-website skill's own check of a partner's public files. */
  async checkFiles() {
    const script = path.join(ROOT, "vendor/agentify/scripts/check_partner.mjs");
    const result = await promisify(execFile)(process.execPath, [script, `${this.origin}/${this.desk.network}`, "--origin", CALLER]).catch(error => error);
    this.say(!result.code, `Other sites can load its manifest, agent network and bridge${result.code ? `:\n${result.stdout}` : ""}`);
  }

  async checkServer() {
    const api = `${this.origin}/api/desk`;
    const ask = (url, options = {}) => fetch(url, { signal: AbortSignal.timeout(15_000), ...options });
    const [info, crossSite, unknown, items] = await Promise.all([
      ask(`${api}?op=info`),
      ask(`${api}?op=info`, { headers: { "Sec-Fetch-Site": "cross-site" } }),
      ask(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "verify", item_ref: `${this.desk.prefix}-NONE`, answer: "x" }) }),
      ask(`${this.origin}/lib/inventory.js`),
    ]);
    if (info.status === 404) return console.log("SKIP The desk has no /api/desk, so its server was not made with this kit");
    this.say(info.ok && !info.headers.has("access-control-allow-origin") && crossSite.status === 403, "Its server answers its own pages and refuses other sites");
    this.say(unknown.status === 200, unknown.status === 503 ? "It can check answers: set DESK_SECRET on your host, then deploy again" : "It can check an owner's answer");
    this.say(items.status === 404, "Its list of items is not served as a file");
  }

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
      const say = async text => {
        await page.fill("#ns-input", text);
        await page.click("#ns-send");
      };
      const answered = () => page.waitForSelector('.ns-inputbar[data-turn-active="false"]');

      const shown = [];
      for (const category of CATEGORIES) {
        await say(`I lost my ${category} in the last 30 days, on the ${desk.match_words[0]}`);
        if (category === CATEGORIES[0]) await page.click(".ns-consent [data-d=always]");
        await answered();
        const result = await page.evaluate(async host => {
          const { LostlinePage } = await import("/js/lostline-page.js");
          return LostlinePage.page.calls.searches.get(host);
        }, new URL(this.origin).host);
        if (!result?.matches) return this.say(false, `Its agent searches when Lostline asks. For "${category}" it gave no result.`);
        shown.push(...result.matches);
      }
      this.say(true, `Its agent answered all ${CATEGORIES.length} searches, with ${shown.length} matches`);
      const extra = [...new Set(shown.flatMap(match => Object.keys(match)))].filter(field => !COARSE.includes(field));
      this.say(!extra.length, `A search shows only coarse facts${extra.length ? `, but this one also showed: ${extra.join(", ")}` : ""}`);

      if (!shown.length) return console.log("SKIP No item to claim: the desk has none from the last 30 days");
      await say(`Claim ${shown[0].item_ref}`);
      await page.waitForSelector('.ns-action-window, .ns-inputbar[data-turn-active="false"]');
      this.say(!await page.locator(".ns-action-window").count(), "It opens no claim window for a caller it does not trust");
    } finally {
      await browser.close();
      server.close();
      await rm(outDir, { recursive: true, force: true });
    }
  }
}

const address = process.argv[2];
if (!URL.canParse(address)) throw new Error("Give the desk's address, such as https://harbour-ferry-lost.example");
const failed = await new DeskCheck(new URL(address).origin).run().catch(error => {
  console.log(`FAIL ${error.message}`);
  return "Something";
});
console.log(failed ? `\n${failed} to fix.` : "\nThis desk is ready. Ask a caller, such as Lostline, to add its address.");
process.exit(failed ? 1 : 0);
