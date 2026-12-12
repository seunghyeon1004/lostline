// The Lostline flow with a real model, the way a judge would use it: their own
// OpenRouter key in the browser, the live sites, plain-English messages.
//
// Usage:
//   LOSTLINE_KEY_FILE=/path/openrouter.env node tests/e2e/run-real.mjs --model <id> [--runs 3] [--env prod] [--headed]
// The key file holds OPENROUTER_API_KEY=... It is read here, put only in the test
// browser's storage (as the settings panel would), and never printed or written out.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const opt = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const env = opt("env", "prod");
const model = opt("model", "google/gemma-4-31b-it:free");
const runs = Number(opt("runs", "3"));
const headed = argv.includes("--headed");
const keyFile = process.env.LOSTLINE_KEY_FILE;
if (!keyFile) throw new Error("Set LOSTLINE_KEY_FILE to a file with OPENROUTER_API_KEY=...");
const KEY = /OPENROUTER_API_KEY\s*=\s*"?([^"\s]+)/.exec(await readFile(keyFile, "utf8"))?.[1];
if (!KEY) throw new Error("No OPENROUTER_API_KEY in the key file.");
const ROUTER = "https://openrouter.ai/api/v1";
const origins = JSON.parse(await readFile(path.join(ROOT, "kit/origins.json"), "utf8"))[env];
const deskOrigins = Object.entries(origins).filter(([k]) => k !== "lostline").map(([, v]) => v);
const CONTACT = { name: "Demo Person", phone: "+1 555 0100 999" };
const outDir = path.join(ROOT, "test-results", `real-${model.replace(/[^a-z0-9]+/gi, "-")}`);
await mkdir(outDir, { recursive: true });

function redact(text) {
  return String(text).split(KEY).join("[key]");
}

async function oneRun(index) {
  const steps = [];
  const step = (name, ok, detail = "") => {
    steps.push({ name, ok: Boolean(ok), detail: redact(detail).slice(0, 400) });
    console.log(`  ${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${redact(detail).slice(0, 200)}` : ""}`);
    return ok;
  };
  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(({ key, model: m, router }) => {
    if (!localStorage.getItem("nsweb-byok-profiles-v1")) {
      const now = new Date().toISOString();
      localStorage.setItem("nsweb-byok-profiles-v1", JSON.stringify({ version: 1, selectedId: "judge", updatedAt: now, profiles: [{ id: "judge", name: "OpenRouter", key, model: m, router, runner: false, updatedAt: now }] }));
    }
  }, { key: KEY, model, router: ROUTER });
  const modelBodies = [];
  const deskRequests = [];
  context.on("request", request => {
    const url = request.url();
    if (url.startsWith(ROUTER) && request.method() === "POST") modelBodies.push(request.postData() || "");
    if (deskOrigins.some(o => url.startsWith(o))) deskRequests.push({ url, headers: JSON.stringify(request.headers()), body: request.postData() || "" });
  });
  const page = await context.newPage();
  const started = Date.now();

  async function turn(message, timeoutMs = 240000) {
    const before = await page.locator("#ns-msgs .ns-msg.bot").count();
    await page.fill("#ns-input", message);
    await page.press("#ns-input", "Enter");
    const deadline = Date.now() + timeoutMs;
    let sawActive = false;
    while (Date.now() < deadline) {
      const allow = page.locator(".ns-consent:not(.ns-action-window) .ns-consent-actions button[data-d='allow']").first();
      if (await allow.count()) {
        await allow.click();
        continue;
      }
      const open = page.locator(".ns-action-window .ns-consent-actions button[data-d='open']").first();
      if (await open.count()) {
        const popupPromise = context.waitForEvent("page", { timeout: 30000 });
        await open.click();
        const popup = await popupPromise;
        try {
          await popup.waitForSelector("#return-name", { timeout: 30000 });
          await popup.fill("#return-name", CONTACT.name);
          await popup.fill("#return-phone", CONTACT.phone);
          await popup.click("button[type=submit]");
          await popup.waitForEvent("close", { timeout: 30000 }).catch(() => {});
        } catch (error) {
          steps.push({ name: "return window", ok: false, detail: error.message.split("\n")[0] });
          await popup.close().catch(() => {});
        }
        continue;
      }
      const active = await page.locator(".ns-inputbar[data-turn-active='true']").count();
      if (active) sawActive = true;
      if (!active && (sawActive || Date.now() - deadline + timeoutMs > 4000)) {
        const count = await page.locator("#ns-msgs .ns-msg.bot").count();
        if (count > before) break;
      }
      await page.waitForTimeout(400);
    }
    const texts = await page.locator("#ns-msgs .ns-msg.bot").allInnerTexts();
    // Models often write references with non-breaking hyphens; read them as plain ones.
    return texts.slice(before).join("\n").replace(/[\u2010-\u2015\u2212]/g, "-");
  }

  let ok = false;
  try {
    await page.goto(`${origins.lostline}/`, { waitUntil: "load" });
    await page.waitForFunction(() => /ready/i.test(document.querySelector("#assistant-status")?.textContent || ""), null, { timeout: 30000 });
    const found = await turn("I lost my blue backpack yesterday between the airport and the stadium. I took the metro, Line 2.");
    const called = await page.evaluate(() => [...new Set(window.__nsweb.trace.events.filter(e => e.kind === "remote_call" && e.phase === "start").map(e => e.peerOrigin))]);
    const onRoute = [origins.calder_airport, origins.calder_metro, origins.riverside_stadium].map(o => new URL(o).host);
    const offRoute = new URL(origins.bluecab).host;
    step("report: every on-route desk searched (airport, metro, stadium)", onRoute.every(h => called.includes(h)), called.join(", "));
    step("report: the off-route cab desk never contacted", !called.includes(offRoute) && !deskRequests.some(r => r.url.startsWith(origins.bluecab)), "");
    const listed = /MET-E82M/.test(found);
    step("matches: the metro desk's blue backpack is listed", listed, found.replace(/\s+/g, " "));
    const verified = await turn("The one at the metro desk, MET-E82M. My answer to its question: a small brass whistle hangs on the zip.");
    const token = /\b([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})\b/.exec(verified)?.[1];
    step("verify: desk verified the answer and gave a claim token", token, verified.replace(/\s+/g, " "));
    const booked = await turn("Yes, please book the return.");
    const receipt = await page.textContent("#receipt-list");
    const requestId = /MET-R-[A-Z2-9]{6}/.exec(receipt)?.[0];
    ok = step("return: booked in the desk's window, receipt on the page", requestId, `${requestId || "no receipt"}; chat: ${booked.replace(/\s+/g, " ")}`);
    step("chat names the same request number", requestId && booked.includes(requestId), "");
  } catch (error) {
    step("flow ran to the end", false, error.message.split("\n")[0]);
  }
  const leaks = modelBodies.filter(b => Object.values(CONTACT).some(v => b.includes(v))).length;
  step("privacy: no model call contained the contact details", leaks === 0, `${modelBodies.length} model calls`);
  const keyAtDesk = deskRequests.filter(r => r.headers.includes(KEY) || r.body.includes(KEY) || /"authorization"/i.test(r.headers)).length;
  step("privacy: no desk request carried the key", keyAtDesk === 0, `${deskRequests.length} desk requests`);
  await page.screenshot({ path: path.join(outDir, `run-${index}.png`), fullPage: true }).catch(() => {});
  const transcript = redact((await page.locator("#ns-msgs").innerText().catch(() => "")));
  await browser.close();
  return { run: index, ok: ok && steps.every(s => s.ok), seconds: Math.round((Date.now() - started) / 1000), modelCalls: modelBodies.length, steps, transcript };
}

async function usage() {
  const response = await fetch(`${ROUTER}/key`, { headers: { Authorization: `Bearer ${KEY}` } });
  const data = (await response.json()).data || {};
  return { usage: data.usage, limit: data.limit, limit_remaining: data.limit_remaining, is_free_tier: data.is_free_tier };
}

const before = await usage();
const results = [];
for (let i = 1; i <= runs; i++) {
  console.log(`Run ${i}/${runs} with ${model}`);
  results.push(await oneRun(i));
}
const after = await usage();
const passed = results.filter(r => r.ok).length;
const summary = { model, env, at: new Date().toISOString(), passed, runs, usageBefore: before, usageAfter: after, results };
await writeFile(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
console.log(`\n${passed}/${runs} runs passed with ${model}. Key usage ${before.usage} -> ${after.usage} USD (limit ${after.limit}). Details: ${path.relative(ROOT, outDir)}/summary.json`);
