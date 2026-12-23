// The steps of docs/PUBLISH_YOUR_DESK.md, with the example desk: build it from its folder,
// check it from the outside, and add it to a Lostline by its address.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startSite } from "../../tools/dev-server.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FERRY = "http://127.0.0.1:8705";
const node = async (...args) => (await promisify(execFile)(process.execPath, args, { cwd: ROOT })).stdout;

test("the example desk is built, passes the check and joins a Lostline", { skip: process.env.LOSTLINE_ENV === "prod" }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "lostline-kit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.match(await node("kit/make-desk.mjs", "--from", "kit/example", "--origin", FERRY, "--caller", "http://localhost:8700", "--out", dir), /6 items/);
  const server = await startSite({ dir: path.join(dir, "harbour-ferry-lost"), port: 8705 });
  t.after(() => server.close());

  const report = await node("tools/check-desk.mjs", FERRY);
  assert.match(report, /answered all 16 searches, with 6 matches/);
  assert.match(report, /This desk is ready/);

  const files = ["--config", path.join(dir, "desks.json"), "--origins", path.join(dir, "origins.json"), "--env", "local"];
  await cp(path.join(ROOT, "kit/desks.config.json"), files[1]);
  await cp(path.join(ROOT, "kit/origins.json"), files[3]);
  await node("kit/add-desk.mjs", FERRY, ...files);
  await node("kit/add-desk.mjs", FERRY, ...files);
  await node("kit/make-lostline.mjs", ...files, "--out", dir);
  const manifest = JSON.parse(await readFile(path.join(dir, "lostline/public/agent-manifest.json"), "utf8"));
  assert.equal(manifest.allowed_peers.filter(origin => origin === FERRY).length, 1);
});
