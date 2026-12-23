// Builds every site into a temporary folder with the kit. The builders themselves run the
// skill's network check and stop on a warning.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { makeDesk } from "../../kit/make-desk.mjs";
import { makeLostline } from "../../kit/make-lostline.mjs";

const json = async file => JSON.parse(await readFile(new URL(`../../${file}`, import.meta.url), "utf8"));
const config = await json("kit/desks.config.json");
const origins = await json("kit/origins.json");

/** Everything a desk serves as files, except the vendored runtime, in lower case. */
async function publicText(site) {
  const files = (await readdir(path.join(site, "public"), { withFileTypes: true, recursive: true }))
    .filter(entry => entry.isFile() && !entry.parentPath.includes(`${path.sep}runtime`));
  return (await Promise.all(files.map(entry => readFile(path.join(entry.parentPath, entry.name), "utf8")))).join("\n").toLowerCase();
}

const inTempFolder = body => async t => {
  const outDir = await mkdtemp(path.join(tmpdir(), "lostline-"));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await body(outDir);
};

for (const env of ["local", "prod"]) {
  test(`the kit builds all five sites for ${env}, and no public file holds private data`, inTempFolder(async outDir => {
    await Promise.all(config.desks.map(async desk => {
      const { items } = await json(`data/inventory/${desk.id}.json`);
      const site = await makeDesk({ desk, origins: origins[env], items, outDir });
      const text = await publicText(site);
      for (const item of items) {
        const secret = item.details.split(": ")[1].replace(/\.$/, "").toLowerCase();
        assert.ok(!text.includes(secret), `${desk.id} shows "${secret}" (${item.id})`);
        assert.ok(!text.includes(item.id.toLowerCase()), `${desk.id} lists ${item.id}`);
      }
      const facts = await readFile(path.join(site, "public/js/desk-config.js"), "utf8");
      assert.deepEqual(JSON.parse(facts.match(/"trustedCallers": (\[[^\]]*\])/)[1]), [origins[env].lostline, origins[env][desk.id]]);
    }));
    const lostline = await makeLostline({ config, origins: origins[env], outDir });
    const manifest = JSON.parse(await readFile(path.join(lostline, "public/agent-manifest.json"), "utf8"));
    assert.deepEqual(manifest.allowed_peers, config.desks.map(desk => origins[env][desk.id]));
    assert.equal(manifest.peer_policy.mode, "closed");
  }));
}

test("a fifth desk joins with one entry in the config and no new code", inTempFolder(async outDir => {
  const ferry = { ...config.desks[1], id: "harbour_ferry", key: "ferry", match_words: ["ferry", "boat"], network: "harbour_ferry_desk", project: "harbour-ferry-lost", prefix: "FER", name: "Harbour Ferry Lost Property", short: "Ferry", operator: "Harbour Ferry", zones: ["Pier 3"], courier: null };
  const withFerry = { ...config, desks: [...config.desks, ferry] };
  const ferryOrigins = { ...origins.local, harbour_ferry: "http://127.0.0.1:8705" };
  await makeDesk({ desk: ferry, origins: ferryOrigins, items: [], outDir });
  const site = await makeLostline({ config: withFerry, origins: ferryOrigins, outDir });
  const read = file => readFile(path.join(site, file), "utf8");
  assert.match(await read("public/lostline.hocon"), /FER- harbour_ferry_desk/);
  assert.ok(JSON.parse(await read("public/agent-manifest.json")).allowed_peers.includes("http://127.0.0.1:8705"));
  assert.match(await read("vercel.json"), /frame-src [^;]*http:\/\/127\.0\.0\.1:8705/);
}));
