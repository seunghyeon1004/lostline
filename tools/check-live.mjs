// A quick health check of the live sites, for the days when nobody deploys.
//
// It looks for what our own tests cannot see, because it changes outside this repo:
//   1. every origin answers, with a manifest and a network file other sites may read;
//   2. each desk's server answers a search;
//   3. a visitor without a key gets an answer from the AI model that the site pays for;
//   4. the "Connect with ..." buttons still reach a sign-in page that works. (Otari moved
//      its sign-in on 20 December 2026 and every copy of the runtime made before that
//      sent visitors to an error page.)
//   5. the runtime we serve is the one in this repo.
//
// Usage: node tools/check-live.mjs [--env prod|local] [--no-browser]
// Takes about 20 seconds. Exit code 1 when anything is wrong.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hostedHere } from "../kit/site.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const env = argv.includes("--env") ? argv[argv.indexOf("--env") + 1] : "prod";
const origins = JSON.parse(await readFile(path.join(ROOT, "kit/origins.json"), "utf8"))[env];
const RUNTIME_FILES = ["engine.js", "runner.js", "otari-connect.js", "openrouter-connect.js", "ui.js"];

const results = [];
function note(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}

async function get(url, options = {}) {
  return fetch(url, { signal: AbortSignal.timeout(20000), ...options });
}

/** :param ours: Whether this repo builds the site. Another desk may run another runtime. */
async function checkSite(key, origin, ours) {
  try {
    const page = await get(`${origin}/`);
    const manifestReply = await get(`${origin}/agent-manifest.json`, { headers: { Origin: "https://example.com" } });
    const manifest = await manifestReply.json();
    const network = await get(new URL(manifest.networks[0].hocon, `${origin}/`), { headers: { Origin: "https://example.com" } });
    const cors = [manifestReply, network].every(r => r.headers.get("access-control-allow-origin") === "*");
    note(`${key} answers with a manifest and a network other sites may read`, page.ok && manifestReply.ok && network.ok && cors, `page ${page.status}, manifest ${manifestReply.status}, network ${network.status}, CORS ${cors ? "open" : "missing"}`);
    if (!ours) return;
    const stale = [];
    for (const file of RUNTIME_FILES) {
      const [live, ours] = await Promise.all([get(`${origin}/runtime/${file}`).then(r => r.text()), readFile(path.join(ROOT, "vendor/agentify/runtime", file), "utf8")]);
      if (live !== ours) stale.push(file);
    }
    note(`${key} serves this repo's runtime`, stale.length === 0, stale.length ? `different: ${stale.join(", ")}` : "");
  } catch (error) {
    note(`${key} answers`, false, error.message);
  }
}

async function checkDesk(key, origin) {
  const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  try {
    const reply = await get(`${origin}/api/desk?op=search&category=backpack&lost_from=${day}`);
    const body = await reply.json();
    note(`${key}'s server answers a search`, reply.ok && body.ok === true, `HTTP ${reply.status}`);
  } catch (error) {
    note(`${key}'s server answers a search`, false, error.message);
  }
}

// Press the first example and decline every card, so that no desk is asked.
async function checkWithoutKey(browser, origin) {
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${origin}/`);
  const said = page.locator("#ns-msgs .ns-msg.bot").last();
  const greeting = await said.innerText();
  await page.click('#examples button:first-child[aria-disabled="false"]');
  for (const _card of ["airport", "metro", "stadium"]) await page.click(".ns-consent [data-d=decline]");
  await page.waitForSelector('.ns-inputbar[data-turn-active="false"]');
  const [answer, contacted, who] = await Promise.all([said, page.locator("#count-contacted"), page.locator("#assistant-status")].map(element => element.innerText()));
  note("a visitor without a key gets an answer, and after three times no nobody was asked", answer !== greeting && contacted === "0", answer.split("\n")[0].slice(0, 120));
  note("the AI model that the site pays for wrote it", who.includes("An AI model answers here"), who.slice(0, 60));
}

// Press each sign-in button and see where it leads. Nothing is signed in: the check stops
// at the provider's first page.
async function checkConnectButtons(browser, origin) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${origin}/`, { waitUntil: "load" });
  await page.waitForSelector("#agent-app .ns-settings", { state: "attached", timeout: 30000 });
  const labels = await page.evaluate(() => [...document.querySelectorAll("#agent-app button")].map(b => b.textContent.trim()).filter(t => /^Connect with/i.test(t)));
  note("the settings offer sign-in buttons", labels.length > 0, labels.join(", "));
  await Promise.all(labels.map(async label => {
    const tab = await (await browser.newContext()).newPage();
    try {
      await tab.goto(`${origin}/`, { waitUntil: "load" });
      await tab.waitForSelector("#agent-app .ns-settings", { state: "attached", timeout: 30000 });
      const home = new URL(origin).host;
      const replies = [];
      tab.on("response", r => {
        if (r.request().isNavigationRequest() && new URL(r.url()).host !== home) replies.push({ host: new URL(r.url()).host, status: r.status() });
      });
      await tab.evaluate(text => {
        const button = [...document.querySelectorAll("#agent-app button")].find(b => b.textContent.trim() === text);
        button.closest("details")?.setAttribute("open", "");
        button.click();
      }, label);
      await tab.waitForURL(url => url.host !== home, { timeout: 20000 });
      await tab.waitForLoadState("domcontentloaded");
      const last = replies.at(-1);
      const text = (await tab.locator("body").innerText().catch(() => "")).slice(0, 200).replace(/\s+/g, " ");
      note(`"${label}" reaches a working sign-in page`, Boolean(last) && last.status < 400 && !/wrong_host|invalid_request/.test(text), `${replies.map(r => `${r.host} ${r.status}`).join(" > ")}`);
    } catch (error) {
      note(`"${label}" reaches a working sign-in page`, false, error.message.split("\n")[0]);
    }
  }));
}

const started = Date.now();
const jobs = Object.entries(origins).flatMap(([key, origin]) => {
  const isDesk = key !== "lostline";
  const ours = !isDesk || hostedHere({ id: key });
  return [checkSite(key, origin, ours), ...(isDesk && ours ? [checkDesk(key, origin)] : [])];
});
const browser = argv.includes("--no-browser") ? null : await (await import("playwright")).chromium.launch();
if (browser) {
  const failedWith = name => error => note(name, false, error.message.split("\n")[0]);
  jobs.push(checkWithoutKey(browser, origins.lostline).catch(failedWith("a visitor without a key gets an answer")));
  jobs.push(checkConnectButtons(browser, origins.lostline).catch(failedWith("the sign-in buttons could be checked")));
}
await Promise.all(jobs);
await browser?.close();
const failed = results.filter(ok => !ok).length;
console.log(`\n${results.length - failed}/${results.length} live checks passed (${env}) in ${Math.round((Date.now() - started) / 1000)} s.`);
process.exit(failed ? 1 : 0);
