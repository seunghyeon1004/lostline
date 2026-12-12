// End-to-end run of the whole Lostline flow in a real browser, against the local dev
// servers or the live deployments:
//   report -> consent per desk -> desk agents run in this browser -> coarse matches
//   -> ownership answer checked on the desk's server -> claim token
//   -> return booked in the desk's own window -> receipt.
//
// The model is tests/e2e/policy-model.mjs, served at a fake router address that the
// browser context intercepts, so no provider key is needed. Everything else is real:
// the runtime, the consent cards, the cross-origin bridges and the desk servers.
//
// Usage: node tests/e2e/run-flow.mjs --env local|prod [--headed] [--out test-results/e2e]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { policy, toSse } from "./policy-model.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const env = argv.includes("--env") ? argv[argv.indexOf("--env") + 1] : "local";
const headed = argv.includes("--headed");
const outDir = path.resolve(ROOT, argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : `test-results/e2e-${env}`);
const origins = JSON.parse(await readFile(path.join(ROOT, "kit/origins.json"), "utf8"))[env];
const ROUTER = "https://llm.e2e.invalid/v1";
const MODEL = "lostline-policy-1";
const KEY = `e2e-key-${Math.random().toString(36).slice(2, 12)}`;
const CONTACT = { name: "Demo Person", phone: "+1 555 0100 999", email: "demo@example.com" };
const deskOrigins = Object.entries(origins).filter(([k]) => k !== "lostline").map(([, v]) => v);

const log = [];
const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}

let servers = [];
if (env === "local") {
  const { startAll } = await import("../../tools/dev-server.mjs");
  servers = await startAll();
}

const browser = await chromium.launch({ headless: !headed });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const llmBodies = [];
const deskRequests = [];

// Provider faults, to check that a rate-limited model call is retried and that a
// step can be resumed: the desk's first VERIFY call for the right answer gets one 429,
// and its RETURN calls get 503 until the retries run out once.
const faults = { verify429: 1, return503: 4, served: [] };
function injectedFault(body) {
  const system = JSON.stringify(body.messages.find(m => m.role === "system")?.content || "");
  if (!/lost-property desk of/.test(system) || body.messages.some(m => m.role === "tool")) return null;
  const users = JSON.stringify(body.messages.filter(m => m.role === "user"));
  if (faults.verify429 > 0 && /VERIFY/.test(users) && /whistle/.test(users)) {
    faults.verify429 -= 1;
    return { status: 429, retryAfter: "1" };
  }
  if (faults.return503 > 0 && /RETURN item=/.test(users)) {
    faults.return503 -= 1;
    return { status: 503, retryAfter: "1" };
  }
  return null;
}

await context.route(`${ROUTER}/**`, async route => {
  const request = route.request();
  if (request.method() === "OPTIONS") {
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, GET" } });
  }
  if (request.url().endsWith("/models")) {
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ data: [{ id: MODEL }] }) });
  }
  const body = request.postDataJSON();
  const fault = injectedFault(body);
  if (fault) {
    faults.served.push(fault.status);
    log.push({ at: new Date().toISOString(), llm: `injected HTTP ${fault.status}` });
    return route.fulfill({ status: fault.status, headers: { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-expose-headers": "Retry-After", "retry-after": fault.retryAfter }, body: JSON.stringify({ error: { message: "Rate limit exceeded (injected by the test)", code: fault.status } }) });
  }
  llmBodies.push({ auth: request.headers().authorization || "", body: JSON.stringify(body) });
  let reply;
  try {
    reply = policy(body);
  } catch (error) {
    reply = { content: `policy error: ${error.message}` };
  }
  log.push({ at: new Date().toISOString(), llm: reply.toolCalls ? reply.toolCalls.map(t => `${t.name}(${JSON.stringify(t.arguments)})`).join(", ") : `answer: ${reply.content.slice(0, 160)}` });
  return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "access-control-allow-origin": "*" }, body: toSse(reply, MODEL) });
});

function frameUrl(request) {
  try {
    return request.frame().url();
  } catch {
    return "(navigation)";
  }
}

context.on("request", request => {
  const url = request.url();
  if (deskOrigins.some(o => url.startsWith(o))) {
    deskRequests.push({ url, method: request.method(), headers: request.headers(), body: request.postData() || "", frame: frameUrl(request) });
  }
});

// The visitor's saved model setup: a fake key for the fake router (as if typed in settings).
await context.addInitScript(({ key, model, router }) => {
  if (!localStorage.getItem("nsweb-byok-profiles-v1")) {
    const now = new Date().toISOString();
    localStorage.setItem("nsweb-byok-profiles-v1", JSON.stringify({ version: 1, selectedId: "e2e", updatedAt: now, profiles: [{ id: "e2e", name: "E2E policy model", key, model, router, runner: false, updatedAt: now }] }));
  }
}, { key: KEY, model: MODEL, router: ROUTER });

await context.addInitScript(() => {
  window.__statusLog = [];
  document.addEventListener("DOMContentLoaded", () => {
    const el = document.querySelector("#assistant-status");
    if (el) new MutationObserver(() => window.__statusLog.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
  });
});

const page = await context.newPage();
page.on("console", msg => {
  if (msg.type() === "error") log.push({ console: msg.text().slice(0, 300) });
});
await mkdir(outDir, { recursive: true });

async function send(message) {
  await page.fill("#ns-input", message);
  await page.press("#ns-input", "Enter");
}

async function allowCards(expected, timeout = 60000) {
  const allowed = [];
  const deadline = Date.now() + timeout;
  while (allowed.length < expected && Date.now() < deadline) {
    const button = page.locator(".ns-consent:not(.ns-action-window) .ns-consent-actions button[data-d='allow']").first();
    if (await button.count()) {
      const card = button.locator("xpath=ancestor::div[contains(@class,'ns-consent')]");
      allowed.push((await card.locator(".ns-consent-sub").textContent()).split(" ")[0]);
      await button.click();
    } else {
      await page.waitForTimeout(200);
    }
  }
  return allowed;
}

async function lastBotText() {
  return page.locator("#ns-msgs .ns-msg.bot").last().innerText();
}

async function waitForBot(pattern, timeout = 60000) {
  await page.waitForFunction(re => {
    const msgs = [...document.querySelectorAll("#ns-msgs .ns-msg.bot")];
    return msgs.some(m => new RegExp(re).test(m.innerText));
  }, pattern.source, { timeout });
  const msgs = await page.locator("#ns-msgs .ns-msg.bot").allInnerTexts();
  return msgs.filter(t => pattern.test(t)).at(-1);
}

try {
  await page.goto(`${origins.lostline}/`, { waitUntil: "load" });
  await page.waitForFunction(() => /ready/i.test(document.querySelector("#assistant-status")?.textContent || ""), null, { timeout: 30000 });
  check("Lostline boots with the visitor's own model setup", true, await page.textContent("#assistant-status"));
  await page.screenshot({ path: path.join(outDir, "01-home.png"), fullPage: true });

  // 1. Report and fan-out with one consent card per desk.
  await send("I lost my blue backpack yesterday between the airport and the stadium. I took the metro, Line 2.");
  const hostsAllowed = await allowCards(3);
  check("one consent card per desk on the route, before any contact", hostsAllowed.length === 3, hostsAllowed.join(", "));
  const results = await waitForBot(/what the desks found/i, 90000);
  check("coarse matches come back from the desks", /MET-[A-Z2-9]{4}/.test(results), results.replace(/\n/g, " | ").slice(0, 300));
  const heroRef = /Blue backpack \((MET-[A-Z2-9]{4})\)/.exec(results)?.[1];
  check("the metro desk's blue backpack is listed with its question", Boolean(heroRef) && /What hangs on the zip\?/.test(results), heroRef);
  const deskReportsBeforeConsent = deskRequests.filter(r => r.url.startsWith(origins.bluecab)).length;
  check("the cab desk (not on the route) was never contacted", deskReportsBeforeConsent === 0, `${deskReportsBeforeConsent} requests`);
  await page.screenshot({ path: path.join(outDir, "02-matches.png"), fullPage: true });

  // 2. A wrong answer, then the right one.
  await send(`It's the ${heroRef} one: a red carabiner`);
  await allowCards(1);
  const wrong = await waitForBot(/Not verified/i);
  check("a wrong answer is refused by the desk, with attempts left", /attempts? left/i.test(wrong), wrong.slice(0, 160));
  await send(`It's the ${heroRef} one: a small brass whistle`);
  await allowCards(1);
  const verified = await waitForBot(/VERIFIED/);
  const token = /Claim token ([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})/.exec(verified)?.[1];
  check("the right answer is verified by the desk's server and gives a claim token", Boolean(token), token);
  const statusLog = await page.evaluate(() => window.__statusLog);
  check("a 429 from the model provider was retried, with a plain status line", faults.served[0] === 429 && statusLog.some(t => /rate limiting. Retrying/.test(t)), statusLog.find(t => /Retrying/.test(t)) || "no retry status");

  // 3a. The provider keeps failing during the return step; retries run out, the desk
  // says so, and the visitor sends the same step again: no second consent card.
  await send("Yes, please book the return.");
  await allowCards(1);
  const failed = await waitForBot(/did not book it/, 90000);
  check("after the retries run out the step fails plainly", faults.served.filter(x => x === 503).length === 4, failed.replace(/\s+/g, " ").slice(0, 140));

  // 3. Book the return in the desk's own window.
  await send("Yes, please book the return.");
  const asked = await allowCards(1, 8000);
  check("the same step resumes without asking for consent again", asked.length === 0, `${asked.length} new cards`);
  const openButton = page.locator(".ns-action-window button[data-d='open']").last();
  await openButton.waitFor({ timeout: 60000 });
  const popupPromise = context.waitForEvent("page");
  await openButton.click();
  const popup = await popupPromise;
  await popup.waitForSelector("#return-name", { timeout: 30000 });
  check("the return window opens on the desk's own origin", new URL(popup.url()).origin === origins.calder_metro, popup.url());
  await popup.fill("#return-name", CONTACT.name);
  await popup.fill("#return-phone", CONTACT.phone);
  await popup.fill("#return-email", CONTACT.email);
  await popup.screenshot({ path: path.join(outDir, "03-return-window.png"), fullPage: true });
  const closed = popup.waitForEvent("close", { timeout: 30000 }).then(() => "closed");
  await popup.click("button[type=submit]");
  let receiptInWindow = null;
  try {
    await popup.waitForSelector(".receipt .code", { timeout: 5000 });
    receiptInWindow = await popup.textContent(".receipt .code");
    await popup.screenshot({ path: path.join(outDir, "04-return-booked.png"), fullPage: true }).catch(() => {});
  } catch {
    // The runtime closes the desk's window as soon as the action returns.
  }
  check("the desk's window closes once the return is booked", (await closed) === "closed");
  const booked = await waitForBot(/Return booked/);
  const requestId = /Request number ([A-Z]{3}-R-[A-Z2-9]{6})/.exec(booked)?.[1];
  check("the chat gets the request number from the desk", requestId && (!receiptInWindow || requestId === receiptInWindow), `${requestId} (window showed ${receiptInWindow || "closed first"})`);
  await page.waitForSelector("#receipt-list .receipt-item", { timeout: 10000 });
  check("the page's receipt panel shows it, read from the runtime trace", (await page.textContent("#receipt-list")).includes(requestId));
  await page.screenshot({ path: path.join(outDir, "05-receipt.png"), fullPage: true });

  // 4. Privacy and key checks over everything the browser sent.
  const contactValues = Object.values(CONTACT);
  const llmLeaks = llmBodies.filter(b => contactValues.some(v => b.body.includes(v)));
  check("no model call ever contained the owner's name, phone or email", llmLeaks.length === 0, `${llmBodies.length} model calls scanned`);
  check("every model call carried the visitor's key, to the visitor's router only", llmBodies.every(b => b.auth === `Bearer ${KEY}`));
  const keyAtDesk = deskRequests.filter(r => JSON.stringify(r.headers).includes(KEY) || r.body.includes(KEY) || r.headers.authorization);
  check("no request to any desk origin carried the key or an Authorization header", keyAtDesk.length === 0, `${deskRequests.length} desk requests scanned`);
  const contactAtDesk = deskRequests.filter(r => contactValues.some(v => r.body.includes(v)));
  check("the contact details went only to the metro desk, from its own window", contactAtDesk.length === 1 && contactAtDesk[0].url.startsWith(origins.calder_metro) && contactAtDesk[0].frame.startsWith(origins.calder_metro), contactAtDesk.map(r => `${r.url} from ${r.frame}`).join(", "));
  const contacted = await page.textContent("#count-contacted");
  check("the trace panel counts 3 desk sites contacted", contacted.trim() === "3", contacted);
} catch (error) {
  check("flow completed", false, error.message.split("\n")[0]);
  await page.screenshot({ path: path.join(outDir, "error.png"), fullPage: true }).catch(() => {});
} finally {
  await writeFile(path.join(outDir, "run.json"), JSON.stringify({ env, origins, at: new Date().toISOString(), checks, log, deskRequests: deskRequests.map(r => ({ method: r.method, url: r.url, frame: r.frame })) }, null, 2));
  await browser.close();
  for (const s of servers) s.close();
  const failed = checks.filter(c => !c.ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} checks passed (${env}). Details: ${path.relative(ROOT, outDir)}/run.json`);
  process.exit(failed ? 1 : 0);
}
