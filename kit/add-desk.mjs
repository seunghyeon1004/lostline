// Adds a desk that runs somewhere else to Lostline, from the facts on its own site.
// Its items and rules stay where they are: Lostline only learns its address.
//
// Usage: node kit/add-desk.mjs https://harbour-ferry-lost.example [--env prod]
// Check the desk first with tools/check-desk.mjs. Then build and deploy Lostline.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { readFacts } from "./desk-facts.mjs";
import { parseArgs, readJson, ROOT } from "./site.mjs";

const [address, ...rest] = process.argv.slice(2);
if (!URL.canParse(address)) throw new Error("Give the desk's address, such as https://harbour-ferry-lost.example");
const { config: configFile, origins: originsFile, env } = parseArgs(rest);
const { origin } = new URL(address);
const desk = await readFacts(origin);
const config = await readJson(configFile);
const origins = await readJson(originsFile);

const others = config.desks.filter(entry => entry.id !== desk.id || origins[env][entry.id] !== origin);
for (const field of ["id", "key", "network", "prefix"]) {
  const taken = others.find(entry => entry[field] === desk[field]);
  if (taken) throw new Error(`${taken.name} already uses the ${field} "${desk[field]}".`);
}
config.desks = [...others, desk];
origins[env][desk.id] = origin;
await writeFile(path.resolve(ROOT, configFile), `${JSON.stringify(config, null, 2)}\n`);
await writeFile(path.resolve(ROOT, originsFile), `${JSON.stringify(origins, null, 2)}\n`);
console.log(`Added ${desk.name} at ${origin}. Now build Lostline for "${env}" and deploy it.`);
