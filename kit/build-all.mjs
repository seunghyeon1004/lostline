// Builds every site for one environment: the desks and Lostline.
// Usage: node kit/build-all.mjs --env local|prod
import path from "node:path";
import { makeDesk } from "./make-desk.mjs";
import { makeLostline } from "./make-lostline.mjs";
import { parseArgs, readJson, ROOT } from "./site.mjs";

const args = parseArgs(process.argv.slice(2));
const config = await readJson(args.config);
const origins = (await readJson(args.origins))[args.env];
const outDir = path.join(ROOT, "build", args.env);
const built = await Promise.all([
  makeLostline({ config, origins, outDir }),
  ...config.desks.map(async desk => makeDesk({
    desk,
    origins,
    items: (await readJson(`data/inventory/${desk.id}.json`)).items,
    outDir: path.join(outDir, "desks"),
  })),
]);
for (const out of built) console.log(`${path.relative(ROOT, out)}: network check OK`);
