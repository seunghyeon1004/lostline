// The steps of docs/PUBLISH_YOUR_DESK.md, with the example desk: build it from its folder,
// check it from the outside, and add it to a Lostline by its address.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startSite } from "../../tools/dev-server.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FERRY = "http://127.0.0.1:8705";
const node = async (...args) => (await promisify(execFile)(process.execPath, args, { cwd: ROOT })).stdout;

const skip = process.env.LOSTLINE_ENV === "prod";

/** Build the example desk in a new folder, change its files if asked, and serve it. */
async function serveFerry(t, change = async () => {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "lostline-kit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.match(await node("kit/make-desk.mjs", "--from", "kit/example", "--origin", FERRY, "--caller", "http://localhost:8700", "--out", dir), /6 items/);
  const site = path.join(dir, "harbour-ferry-lost");
  await change(site);
  const server = await startSite({ dir: site, port: 8705 });
  t.after(() => server.close());
  return dir;
}

test("the example desk is built, passes the check and joins a Lostline", { skip }, async t => {
  const dir = await serveFerry(t);

  const report = await node("tools/check-desk.mjs", FERRY);
  assert.match(report, /answered all 16 searches, with 6 matches/);
  assert.match(report, /This desk is ready/);

  const files = ["--config", path.join(dir, "desks.json"), "--origins", path.join(dir, "origins.json"), "--env", "local"];
  await cp(path.join(ROOT, "kit/desks.config.json"), files[1]);
  await cp(path.join(ROOT, "kit/origins.json"), files[3]);
  await node("kit/add-desk.mjs", FERRY, ...files);
  await node("kit/add-desk.mjs", FERRY, ...files);
  await node("kit/make-lostline.mjs", ...files, "--out", dir);
  const peers = async () => JSON.parse(await readFile(path.join(dir, "lostline/public/agent-manifest.json"), "utf8")).allowed_peers;
  assert.equal((await peers()).filter(origin => origin === FERRY).length, 1);

  // The desk was added for "local" only. The other environment still builds, without it.
  await node("kit/make-lostline.mjs", ...files.slice(0, -1), "prod", "--out", dir);
  assert.deepEqual([(await peers()).length, (await peers()).includes(FERRY)], [4, false]);
});

test("the check names what is wrong with a careless desk", { skip }, async t => {
  await serveFerry(t, async site => {
    // Its server answers everybody, shows the question, believes every answer and token.
    await appendFile(path.join(site, "lib/desk-api.js"), `
      const careful = DeskApi.prototype.handle;
      DeskApi.prototype.handle = async function (request) {
        const reply = await careful.call(this, new Request(request, { headers: { ...Object.fromEntries(request.headers), "sec-fetch-site": "same-origin" } }));
        const body = await reply.json();
        for (const match of body.matches || []) match.question = "What hangs on the zip?";
        if (body.result || body.field === "claim_token") return json(200, { ok: true, result: "verified", claim_token: "FREE", receipt: {} });
        return json(reply.status, body);
      };`);
    // Its claim window opens for every site, and its list is among its public files.
    const config = path.join(site, "public/js/desk-config.js");
    await writeFile(config, (await readFile(config, "utf8")).replace("http://localhost:8700", "*"));
    await mkdir(path.join(site, "public/lib"));
    await cp(path.join(site, "lib/inventory.js"), path.join(site, "public/lib/inventory.js"));
  });
  const { code, stdout } = await promisify(execFile)(process.execPath, ["tools/check-desk.mjs", FERRY], { cwd: ROOT }).catch(error => error);
  assert.equal(code, 1);
  assert.deepEqual(stdout.match(/(?<=^FAIL ).*?(?=:|$)/gm).sort(), [
    "A search shows only coarse facts",
    "It books no return without a proof",
    "It refuses a wrong answer",
    "Its claim window stays closed for a caller it does not trust",
    "Its list of items is not served as a file",
    "Its server refuses other sites",
  ]);
});
