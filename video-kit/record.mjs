// Records the page-only clips for the demo video with Playwright's recordVideo.
// Only browser pages are captured (no desktop, no terminal, no other windows).
//
//   node video-kit/record.mjs standin            # the full flow on the live sites, scripted stand-in model
//   LOSTLINE_KEY_FILE=... node video-kit/record.mjs real   # the same flow on a real free model (key stays in the test browser)
//   node video-kit/record.mjs sites              # the five origins and their published agent files
//   node video-kit/record.mjs checkers           # TrustDesk and Agent Atlas on the live sites
//   node video-kit/record.mjs cards              # title, architecture and end cards
//
// Each take writes raw/<take>.webm plus raw/<take>.marks.json (seconds from the start of
// the recording). cut.mjs turns them into numbered mp4 clips.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { policy, toSse } from "../tests/e2e/policy-model.mjs";

const KIT = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(KIT, "..");
const RAW = path.join(KIT, "raw");
const origins = JSON.parse(await readFile(path.join(ROOT, "kit/origins.json"), "utf8")).prod;
const VIEW = { width: 1920, height: 1080 };
const ZOOM = Number(process.env.KIT_ZOOM || 1.3);
const SIZE = { width: 1920, height: 1080 };
const CONTACT = { name: "Sam Rivera", phone: "+1 555 0100 777", email: "sam@example.com" };
const HERO = "MET-E82M";

// A visible pointer, so viewers can follow what the person clicks. Purely visual.
const CURSOR = () => {
  addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.id = "demo-cursor";
    Object.assign(dot.style, {
      position: "fixed", left: "960px", top: "640px", width: "26px", height: "26px", borderRadius: "50%",
      border: "3px solid #1f2a44", background: "rgba(255, 196, 0, 0.45)", zIndex: 2147483647, opacity: "0",
      pointerEvents: "none", transform: "translate(-50%, -50%)",
      transition: "left .55s ease-in-out, top .55s ease-in-out, width .12s, height .12s",
    });
    document.documentElement.append(dot);
    // Positioned in viewport pixels by the recorder, so page zoom does not shift it.
    window.__moveCursor = (x, y) => { dot.style.opacity = "1"; dot.style.left = `${x}px`; dot.style.top = `${y}px`; };
    window.__pressCursor = down => { dot.style.width = dot.style.height = down ? "18px" : "26px"; };
  });
};

class Take {
  constructor(name) {
    this.name = name;
    this.marks = [];
  }

  async open({ initScripts = [], route, zoom = ZOOM } = {}) {
    await mkdir(path.join(RAW, this.name), { recursive: true });
    this.browser = await chromium.launch({ headless: true });
    this.context = await this.browser.newContext({
      viewport: VIEW,
      recordVideo: { dir: path.join(RAW, this.name), size: SIZE },
    });
    await this.context.addInitScript(CURSOR);
    if (zoom !== 1) await this.context.addInitScript(z => addEventListener("DOMContentLoaded", () => { document.body.style.zoom = String(z); }), zoom);
    for (const [fn, arg] of initScripts) await this.context.addInitScript(fn, arg);
    if (route) await this.context.route(route.pattern, route.handler);
    this.page = await this.context.newPage();
    this.t0 = Date.now();
    return this.page;
  }

  mark(label) {
    const at = (Date.now() - this.t0) / 1000;
    this.marks.push({ label, at: Number(at.toFixed(2)) });
    console.log(`  [${at.toFixed(1)}s] ${label}`);
  }

  async close() {
    const videos = [this.page.video(), ...(this.popupVideos || [])].filter(Boolean);
    await this.context.close();
    const files = [];
    for (const [i, v] of videos.entries()) {
      const src = await v.path();
      const dst = path.join(RAW, `${this.name}${i ? `-popup${i}` : ""}.webm`);
      await rename(src, dst);
      files.push(path.basename(dst));
    }
    await this.browser.close();
    await rm(path.join(RAW, this.name), { recursive: true, force: true });
    await writeFile(path.join(RAW, `${this.name}.marks.json`), JSON.stringify({ files, popupStart: this.popupStart ?? null, marks: this.marks, extra: this.extra || {} }, null, 2));
  }
}

async function glide(page, locator, { click = true } = {}) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error("element not visible");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.evaluate(([cx, cy]) => window.__moveCursor?.(cx, cy), [x, y]);
  await page.waitForTimeout(650);
  await page.mouse.move(x, y);
  if (click) {
    await page.evaluate(() => window.__pressCursor?.(true));
    await page.mouse.click(x, y);
    await page.evaluate(() => window.__pressCursor?.(false)).catch(() => {});
  }
}

async function typeMessage(page, text) {
  await glide(page, page.locator("#ns-input"));
  await page.locator("#ns-input").pressSequentially(text, { delay: 38 });
  await page.waitForTimeout(500);
  await glide(page, page.locator("#ns-send"));
  await park(page);
}

// Moves the pointer to the empty left margin, so it does not cover the answer.
async function park(page) {
  await page.evaluate(() => window.__moveCursor?.(70, 980)).catch(() => {});
}

async function scrollTo(page, y) {
  await page.evaluate(top => scrollTo({ top, behavior: "smooth" }), y);
  await page.waitForTimeout(900);
}

async function lostlineUp(page) {
  await page.goto(`${origins.lostline}/`, { waitUntil: "load" });
  await page.waitForFunction(() => /ready/i.test(document.querySelector("#assistant-status")?.textContent || ""), null, { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
}

// Waits for and approves consent cards one by one, slowly enough to read each one.
async function approveCards(take, page, expected, timeoutMs) {
  const allowed = [];
  const deadline = Date.now() + timeoutMs;
  while (allowed.length < expected && Date.now() < deadline) {
    const button = page.locator(".ns-consent:not(.ns-action-window) .ns-consent-actions button[data-d='allow']").first();
    if (await button.count()) {
      await button.scrollIntoViewIfNeeded();
      const card = button.locator("xpath=ancestor::div[contains(@class,'ns-consent')]");
      const host = ((await card.locator(".ns-consent-sub").textContent()) || "").split(/[ ,]/)[0];
      take.mark(`card ${host}`);
      await page.waitForTimeout(1800);
      await glide(page, button);
      await park(page);
      allowed.push(host);
      await page.waitForTimeout(600);
    } else {
      await page.waitForTimeout(250);
    }
  }
  return allowed;
}

async function botTextMatching(page, re, timeoutMs) {
  await page.waitForFunction(src => [...document.querySelectorAll("#ns-msgs .ns-msg.bot")].some(m => new RegExp(src).test(m.innerText)), re.source, { timeout: timeoutMs });
}

async function waitIdle(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  await page.waitForTimeout(800);
  while (Date.now() < deadline) {
    if (!(await page.locator(".ns-inputbar[data-turn-active='true']").count())) return;
    await page.waitForTimeout(300);
  }
}

async function bookInWindow(take, page) {
  const open = page.locator(".ns-action-window button[data-d='open']").last();
  await open.waitFor({ timeout: 240000 });
  await open.scrollIntoViewIfNeeded();
  take.mark("window prompt");
  await page.waitForTimeout(2000);
  const popupPromise = take.context.waitForEvent("page");
  await glide(page, open);
  const popup = await popupPromise;
  take.popupVideos = [...(take.popupVideos || []), popup.video()];
  take.popupStart = (Date.now() - take.t0) / 1000;
  await popup.waitForSelector("#return-name", { timeout: 30000 });
  take.mark("window open");
  await popup.waitForTimeout(1500);
  const slot = popup.locator("input[type=radio]").nth(1);
  if (await slot.count()) await glide(popup, slot);
  for (const [sel, value] of [["#return-name", CONTACT.name], ["#return-phone", CONTACT.phone], ["#return-email", CONTACT.email]]) {
    await glide(popup, popup.locator(sel));
    await popup.locator(sel).pressSequentially(value, { delay: 45 });
  }
  await popup.waitForTimeout(1000);
  take.mark("submit");
  const closed = popup.waitForEvent("close", { timeout: 60000 });
  await glide(popup, popup.locator("button[type=submit]"));
  await closed.catch(() => {});
  take.mark("window closed");
}

async function flow(take, page, { slow }) {
  await lostlineUp(page);
  take.mark("home");
  await page.waitForTimeout(3500);
  await typeMessage(page, "I lost my blue backpack yesterday between the airport and the stadium. I took the metro, Line 2.");
  take.mark("report sent");
  const hosts = await approveCards(take, page, 3, slow ? 240000 : 60000);
  take.extra = { ...(take.extra || {}), hostsAllowed: hosts };
  await botTextMatching(page, new RegExp(HERO.replace("-", "[-‐-―]")), slow ? 240000 : 60000);
  await waitIdle(page, slow ? 120000 : 30000);
  take.mark("matches");
  await page.waitForTimeout(5000);
  if (!slow) {
    await typeMessage(page, `It's the ${HERO} one: a red carabiner`);
    take.mark("wrong answer sent");
    await approveCards(take, page, 1, 60000);
    await botTextMatching(page, /Not verified/i, 60000);
    take.mark("refused");
    await page.waitForTimeout(3500);
  }
  await typeMessage(page, slow
    ? `The one at the metro desk, ${HERO}. My answer to its question: a small brass whistle hangs on the zip.`
    : `It's the ${HERO} one: a small brass whistle`);
  take.mark("right answer sent");
  await approveCards(take, page, 1, slow ? 240000 : 60000);
  await botTextMatching(page, /[A-Z2-9]{4}[-‐-―][A-Z2-9]{4}[-‐-―][A-Z2-9]{4}/, slow ? 240000 : 60000);
  await waitIdle(page, slow ? 120000 : 30000);
  take.mark("verified");
  await page.waitForTimeout(4000);
  await typeMessage(page, "Yes, please book the return.");
  take.mark("book sent");
  await approveCards(take, page, 1, slow ? 240000 : 60000);
  await bookInWindow(take, page);
  await page.waitForFunction(() => /[A-Z]{3}-R-[A-Z2-9]{6}/.test(document.querySelector("#receipt-list")?.textContent || ""), null, { timeout: 120000 });
  await waitIdle(page, slow ? 120000 : 30000);
  take.mark("booked");
  await page.waitForTimeout(3000);
  await glide(page, page.locator("#receipts-title"), { click: false });
  take.mark("receipt panel");
  await page.waitForTimeout(3500);
  const traceTop = await page.locator("#trace-title").evaluate(el => el.getBoundingClientRect().top + scrollY - 20);
  await scrollTo(page, traceTop);
  take.mark("trace");
  await page.waitForTimeout(7000);
  take.extra = { ...take.extra, receipt: (await page.textContent("#receipt-list")).match(/[A-Z]{3}-R-[A-Z2-9]{6}/)?.[0] };
  const text = await page.locator("body").innerText();
  take.extra.middleDots = (text.match(/\u00b7/g) || []).length;
}

async function standin() {
  const take = new Take("standin");
  const ROUTER = "https://stand-in-model.invalid/v1";
  const MODEL = "scripted-stand-in";
  const KEY = `stand-in-${Math.random().toString(36).slice(2, 10)}`;
  const page = await take.open({
    initScripts: [[({ key, model, router }) => {
      if (!localStorage.getItem("nsweb-byok-profiles-v1")) {
        const now = new Date().toISOString();
        localStorage.setItem("nsweb-byok-profiles-v1", JSON.stringify({ version: 1, selectedId: "demo", updatedAt: now, profiles: [{ id: "demo", name: "Stand-in", key, model, router, runner: false, updatedAt: now }] }));
      }
    }, { key: KEY, model: MODEL, router: ROUTER }]],
    route: {
      pattern: `${ROUTER}/**`,
      handler: async route => {
        const request = route.request();
        const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, GET", "access-control-expose-headers": "X-Nsdeploy-LLM-Route" };
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        if (request.url().endsWith("/models")) return route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ data: [{ id: MODEL }] }) });
        await new Promise(r => setTimeout(r, 700)); // a model takes a moment; keeps the take readable
        let reply;
        try { reply = policy(request.postDataJSON()); } catch (e) { reply = { content: `policy error: ${e.message}` }; }
        // Marked as a mock route, so the runtime's own badge says this is not a real model.
        return route.fulfill({ status: 200, headers: { ...cors, "content-type": "text/event-stream", "X-Nsdeploy-LLM-Route": "mock" }, body: toSse(reply, MODEL) });
      },
    },
  });
  await flow(take, page, { slow: false });
  await take.close();
}

async function real() {
  const keyFile = process.env.LOSTLINE_KEY_FILE;
  const KEY = /OPENROUTER_API_KEY\s*=\s*"?([^"\s]+)/.exec(await readFile(keyFile, "utf8"))?.[1];
  if (!KEY) throw new Error("no key");
  const model = process.argv[3] || "nvidia/nemotron-3.5-lightning:free";
  const take = new Take("real");
  const page = await take.open({
    initScripts: [[({ key, m }) => {
      if (!localStorage.getItem("nsweb-byok-profiles-v1")) {
        const now = new Date().toISOString();
        localStorage.setItem("nsweb-byok-profiles-v1", JSON.stringify({ version: 1, selectedId: "or", updatedAt: now, profiles: [{ id: "or", name: "OpenRouter", key, model: m, router: "https://openrouter.ai/api/v1", runner: false, updatedAt: now }] }));
      }
    }, { key: KEY, m: model }]],
  });
  take.extra = { model };
  try {
    await flow(take, page, { slow: true });
  } catch (error) {
    take.extra.error = error.message.split("\n")[0];
    console.log("  real take stopped:", take.extra.error);
  }
  const body = await page.locator("body").innerText().catch(() => "");
  take.extra.keyOnScreen = body.includes(KEY);
  await take.close();
  const marks = await readFile(path.join(RAW, "real.marks.json"), "utf8");
  if (marks.includes(KEY)) throw new Error("key in marks file");
}

async function sites() {
  const take = new Take("sites");
  const page = await take.open();
  const desks = ["calder_airport", "calder_metro", "riverside_stadium", "bluecab"];
  for (const id of desks) {
    await page.goto(`${origins[id]}/`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    take.mark(`desk ${id}`);
    await page.waitForTimeout(3200);
  }
  // The published files themselves, large enough to read, scrolled to the lines that matter.
  async function showJson(url, label, lines) {
    await page.goto(url, { waitUntil: "load" });
    await page.evaluate(() => { document.body.style.zoom = "1.9"; document.body.style.margin = "28px 60px"; });
    const pretty = page.locator("text=Pretty-print").first();
    if (await pretty.count()) await pretty.click().catch(() => {});
    take.mark(label);
    for (const [line, hold] of lines) {
      await page.evaluate(n => {
        const pre = document.querySelector("pre");
        const lh = parseFloat(getComputedStyle(pre).lineHeight) || 16;
        const zoom = parseFloat(document.body.style.zoom) || 1;
        scrollTo({ top: Math.max(0, (n - 2) * lh * zoom), behavior: "smooth" });
      }, line);
      await page.waitForTimeout(hold);
    }
  }
  await showJson(`${origins.calder_metro}/agent-manifest.json`, "desk manifest", [[1, 2600], [27, 2600]]);
  await showJson(`${origins.lostline}/agent-manifest.json`, "lostline manifest", [[1, 1800], [26, 3400]]);
  await take.close();
}

// Counts middle dots in text that is inside the viewport right now.
async function dotsInView(page) {
  return page.evaluate(() => {
    let n = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.nodeValue.includes("\u00b7")) continue;
      const r = t.parentElement.getBoundingClientRect();
      if (r.bottom > 0 && r.top < innerHeight && r.width > 0) n += 1;
    }
    return n;
  });
}

async function checkers() {
  const take = new Take("checkers");
  const page = await take.open();
  await page.goto("https://ghea12.github.io/trustdesk/", { waitUntil: "networkidle" });
  take.mark("trustdesk");
  await glide(page, page.locator("#check-url"));
  await page.locator("#check-url").pressSequentially(`${origins.lostline}/lostline`, { delay: 30 });
  await glide(page, page.getByText("Run the checks", { exact: false }).first());
  take.mark("trustdesk run");
  await park(page);
  const verdictLine = page.getByText(/VERIFIED\. Pass \d+/).first();
  await verdictLine.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  const top = await verdictLine.evaluate(el => el.getBoundingClientRect().top + scrollY - 260);
  await scrollTo(page, Math.max(0, top));
  const verdict = await verdictLine.innerText();
  take.extra = { trustdesk: verdict.slice(0, 80), trustdeskDotsInView: await dotsInView(page) };
  take.mark("trustdesk result");
  await page.waitForTimeout(6000);
  take.extra.trustdeskDotsInViewEnd = await dotsInView(page);
  await page.goto(`https://agent-atlas-phi.vercel.app/?check=${encodeURIComponent(`${origins.lostline}/lostline`)}#report`, { waitUntil: "networkidle" });
  take.mark("atlas");
  await page.waitForTimeout(12000);
  const atlas = await page.locator("body").innerText();
  take.extra.atlas = /Score\s*100\/100/.test(atlas) ? "100/100" : (atlas.match(/Score\s*\S+/) || ["?"])[0];
  take.extra.atlasDotsInView = await dotsInView(page);
  take.mark("atlas result");
  await page.waitForTimeout(5000);
  take.extra.atlasDotsInViewEnd = await dotsInView(page);
  await take.close();
}

async function cards() {
  for (const name of ["card-problem", "card-architecture", "card-end"]) {
    const take = new Take(name);
    const page = await take.open({ zoom: 1 });
    await page.goto(`file://${path.join(KIT, "cards", `${name}.html`)}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    take.mark("start");
    const seconds = Number(await page.evaluate(() => document.body.dataset.seconds || 8));
    await page.waitForTimeout(seconds * 1000);
    take.mark("end");
    await take.close();
  }
}

const jobs = { standin, real, sites, checkers, cards };
const which = process.argv[2];
if (!jobs[which]) throw new Error(`Use one of: ${Object.keys(jobs).join(", ")}`);
console.log(`Recording ${which}`);
await jobs[which]();
console.log("done");
