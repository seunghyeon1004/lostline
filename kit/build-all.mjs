// Builds every site for one environment: the four desks and Lostline.
// Usage: node kit/build-all.mjs --env local|prod
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeDesk, parseArgs } from "./make-desk.mjs";
import { makeLostline } from "./make-lostline.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const config = JSON.parse(await readFile(path.join(ROOT, args.config), "utf8"));
const origins = JSON.parse(await readFile(path.join(ROOT, args.origins), "utf8"))[args.env];
const outDir = path.join(ROOT, "build", args.env);
for (const desk of config.desks) {
  const inventory = JSON.parse(await readFile(path.join(ROOT, `data/inventory/${desk.id}.json`), "utf8"));
  const { out } = await makeDesk({ desk, env: args.env, origins, inventory, outDir: path.join(outDir, "desks") });
  console.log(`desk ${desk.id}: ${path.relative(ROOT, out)} (network check OK)`);
}
const lostline = await makeLostline({ config, origins, outDir });
if (!lostline.ok || /WARNING/.test(lostline.output)) {
  console.error(lostline.output);
  process.exit(1);
}
console.log(`lostline: ${path.relative(ROOT, lostline.out)} (network check OK)`);
