// Builds every desk and Lostline into a temp folder with the kit, then checks that the
// network checks pass and that no public file contains any private inventory detail.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { makeDesk } from "../../kit/make-desk.mjs";
import { makeLostline } from "../../kit/make-lostline.mjs";

const ROOT = new URL("../../", import.meta.url);
const config = JSON.parse(await readFile(new URL("kit/desks.config.json", ROOT), "utf8"));
const origins = JSON.parse(await readFile(new URL("kit/origins.json", ROOT), "utf8"));

async function filesUnder(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) out.push(path.join(entry.parentPath, entry.name));
  }
  return out;
}

for (const env of ["local", "prod"]) {
  test(`kit builds all five sites for ${env}; public files hold no private data`, async () => {
    const outDir = await mkdtemp(path.join(tmpdir(), `lostline-${env}-`));
    try {
      for (const desk of config.desks) {
        const inventory = JSON.parse(await readFile(new URL(`data/inventory/${desk.id}.json`, ROOT), "utf8"));
        const { out } = await makeDesk({ desk, env, origins: origins[env], inventory, outDir });
        const publicFiles = (await filesUnder(path.join(out, "public"))).filter(f => !f.includes(`${path.sep}runtime${path.sep}`));
        const text = (await Promise.all(publicFiles.map(f => readFile(f, "utf8")))).join("\n").toLowerCase();
        for (const item of inventory.items) {
          const secret = item.details.split(": ")[1].replace(/\.$/, "").toLowerCase();
          assert.ok(!text.includes(secret), `${desk.id} public files leak "${secret}" (${item.id})`);
          assert.ok(!text.includes(item.id.toLowerCase()), `${desk.id} public files list item ${item.id}`);
        }
        const manifest = JSON.parse(await readFile(path.join(out, "public/agent-manifest.json"), "utf8"));
        assert.equal(manifest.networks[0].name, desk.network);
        const bridge = await readFile(path.join(out, "public/bridge/bridge-actions.js"), "utf8");
        assert.match(bridge, /callerOrigins: PUBLIC_READS\.has\(name\) \? \["\*"\] : DESK\.trustedCallers/);
        const deskConfig = await readFile(path.join(out, "public/js/desk-config.js"), "utf8");
        assert.ok(deskConfig.includes(JSON.stringify(origins[env].lostline)), "desk trusts Lostline's origin for verify and returns");
      }
      const lostline = await makeLostline({ config, origins: origins[env], outDir });
      assert.ok(lostline.ok, lostline.output);
      assert.ok(!/WARNING/.test(lostline.output), lostline.output);
      const manifest = JSON.parse(await readFile(path.join(lostline.out, "public/agent-manifest.json"), "utf8"));
      assert.deepEqual(manifest.allowed_peers.sort(), config.desks.map(d => origins[env][d.id]).sort());
      assert.equal(manifest.peer_policy.mode, "closed");
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });
}
