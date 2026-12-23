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
    // Without a key the site's own model answers: for Lostline's agent and the four desks'.
    assert.deepEqual([manifest.llm_router.base_url, manifest.llm_router.publisher_funded], [`${origins[env].lostline}/api/ai/v1`, true]);
    const agents = JSON.parse((await readFile(path.join(lostline, "lib/this-site.js"), "utf8")).match(/agents: (\[[^]*\]),/)[1]);
    assert.deepEqual(agents.map(text => text.match(/ (on|desk of) (.+?)( in |\. )/)[2]), ["Lostline", ...config.desks.map(desk => desk.operator)]);
  }));
}

test("a fifth desk joins with one entry in the config and no new code", inTempFolder(async outDir => {
  const ferry = await json("kit/example/desk.json");
  const site = await makeLostline({
    config: { ...config, desks: [...config.desks, ferry] },
    origins: { ...origins.prod, harbour_ferry: "https://harbour-ferry-lost.example" },
    outDir,
  });
  const read = file => readFile(path.join(site, file), "utf8");
  assert.match(await read("public/lostline.hocon"), /FER- harbour_ferry_desk/);
  assert.ok(JSON.parse(await read("public/agent-manifest.json")).allowed_peers.includes("https://harbour-ferry-lost.example"));
  assert.match(await read("vercel.json"), /frame-src [^;]*https:\/\/harbour-ferry-lost\.example/);
}));
