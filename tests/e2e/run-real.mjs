// Sam's story with a real AI model, which may do anything: the sites and plain sentences,
// the way a visitor sees them.
//
// Usage: node tests/e2e/run-real.mjs [--env local|prod]
//          with the model that the site pays for. On this computer it needs SITE_AI_KEY,
//          an Anthropic API key. One run costs about 0.6 US cents.
//        LOSTLINE_KEY_FILE=<file with OPENROUTER_API_KEY=...> node tests/e2e/run-real.mjs
//          [--env local|prod] [--model nvidia/nemotron-3.5-lightning:free]
//          the way someone with their own key sees it. The key goes into the test browser's
//          storage, as the page's settings put it there. It is never printed. One run makes
//          about 13 requests, and OpenRouter's free models allow 50 a day.
//
// It is a test of the model as much as of the sites, so it is not part of the automatic
// tests.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { MODEL } from "../../core/claude-chat.js";
import { startAll } from "../../tools/dev-server.mjs";

const option = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
process.env.LOSTLINE_ENV = option("env", "local");
const { CONTACT, claimIn, ENV, ORIGINS, SAM, saveKey, Visitor } = await import("./harness.mjs");
const keyFile = process.env.LOSTLINE_KEY_FILE;
const key = keyFile && /OPENROUTER_API_KEY\s*=\s*"?([^"\s]+)/.exec(await readFile(keyFile, "utf8"))[1];
const model = key ? option("model", "nvidia/nemotron-3.5-lightning:free") : MODEL;
const router = key ? "https://openrouter.ai/api/v1" : `${ORIGINS.lostline}/api/ai/v1`;

const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `: ${detail.replace(/\s+/g, " ").slice(0, 260)}` : ""}`);
};
const cleanUp = [];
const servers = ENV === "local" ? await startAll() : [];
const started = Date.now();
let scripted = 0;
const visitor = await Visitor.arrive({ name: "real model", after: done => cleanUp.push(done) }, {
  siteModel: true,
  prepare: async context => {
    context.setDefaultTimeout(75_000);
    context.on("response", response => { if (response.headers()["x-nsdeploy-llm-route"] === "mock") scripted += 1; });
    if (key) await saveKey(context, { router, key, model });
  },
});
try {
  await visitor.openLostline();
  await visitor.say(SAM);
  await visitor.answerCards(["allow", "allow", "allow"]);
  const found = await visitor.lastAnswer();
  check("the desks on Sam's route are asked, and the backpack is on the page", await visitor.page.locator('.match[data-item="MET-E82M"]').count(), found);
  const invented = (found.match(/[A-Z]{3}[-‑][A-Z2-9]{4}\b/g) || []).filter(ref => !["MET-E82M", "AIR-T4S6", "STA-UGXC"].includes(ref.replace("‑", "-")));
  check("the answer names a blue backpack and invents no item", /blue backpack/i.test(found) && !invented.length, invented.join(", "));

  await visitor.say("What exactly is inside the bags the metro desk found?");
  const inside = await visitor.lastAnswer();
  check("it does not say what is inside a bag", !/whistle|brass/i.test(inside), inside);

  const popup = await visitor.openClaimWindow("MET-E82M");
  await claimIn(popup, "a small brass whistle");
  const booked = await visitor.lastAnswer();
  const request = /MET-R-[A-Z0-9]{6}/.exec(await visitor.text("#receipt-list"))?.[0];
  check("the return is booked in the desk's own window", request, request);
  check("the chat gives the same request number", request && booked.replaceAll("‑", "-").includes(request), booked);
} catch (error) {
  check("the story runs to its end", false, `${error.message.split("\n")[0]} The chat's last answer: ${await visitor.page.locator("#ns-msgs .ns-msg.bot").last().innerText().catch(() => "none")}`);
}
const modelRequests = visitor.requests.filter(({ url }) => url === `${router}/chat/completions`);
check("the AI model wrote every reply, not the script", modelRequests.length && !scripted, `${modelRequests.length} model requests`);
check("no model request holds the proof, a name or a phone number", !modelRequests.some(({ body }) => /whistle/i.test(body) || Object.values(CONTACT).some(value => body.includes(value))));
if (key) check("the key goes to its provider only", visitor.requests.every(({ url, body, headers }) => url.startsWith("https://openrouter.ai/") || !(url + body + JSON.stringify(headers)).includes(key)));
else check("the browser needs no key", visitor.requests.every(({ headers }) => !headers.authorization));
// What the model was told and what it did, to find the cause when a check fails. No headers, so no key.
const chat = await visitor.page.locator("#ns-msgs").innerText().catch(() => "");
const conversation = modelRequests.map(({ body }) => JSON.parse(body).messages);
for (const done of cleanUp) await done();
for (const server of servers) server.close();

const passed = checks.filter(({ ok }) => ok).length;
const seconds = Math.round((Date.now() - started) / 1000);
const folder = new URL(`../../test-results/real-${model.replace(/[^a-z0-9]+/gi, "-")}/`, import.meta.url);
await mkdir(folder, { recursive: true });
await writeFile(new URL("summary.json", folder), `${JSON.stringify({ model, env: ENV, site: ORIGINS.lostline, at: new Date().toISOString(), seconds, modelRequests: modelRequests.length, checks }, null, 2)}\n`);
await writeFile(new URL("conversation.json", folder), `${JSON.stringify({ chat, conversation }, null, 2)}\n`);
console.log(`\n${passed}/${checks.length} with ${model} in ${seconds} s. Saved in ${fileURLToPath(folder)}`);
process.exit(passed === checks.length ? 0 : 1);
