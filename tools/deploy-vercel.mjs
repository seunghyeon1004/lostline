// Deploys the five sites as five Vercel projects (five origins), in two passes:
//   1. build with kit/origins.json "prod", create/link each project, set the secrets that
//      it does not have yet (never printed), deploy to production;
//   2. read each project's real production host, write it to kit/origins.json if it
//      differs, rebuild and deploy again so every manifest names the real origins.
// Then it checks each desk with check_partner.mjs from Lostline's origin.
//
// Needs: `npx vercel login` done on this machine. Usage: node tools/deploy-vercel.mjs
// Each desk gets a random DESK_SECRET, kept on later deploys, so that live claims stay valid.
// SITE_AI_KEY in the environment, an Anthropic API key, lets Claude answer the visitors who
// bring no key of their own, at the key owner's cost. Without it the scripted demo answers.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { hostedHere } from "../kit/site.mjs";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(await readFile(path.join(ROOT, "kit/desks.config.json"), "utf8"));
const sites = [
  { key: "lostline", project: "lostline", dir: "build/prod/lostline", desk: false },
  ...config.desks.filter(hostedHere).map(d => ({ key: d.id, project: d.project, dir: `build/prod/desks/${d.project}`, desk: true })),
];

async function vercel(args, { cwd, input } = {}) {
  const child = execFile("npx", ["--yes", "vercel", ...args], { cwd: cwd ? path.join(ROOT, cwd) : ROOT, maxBuffer: 1 << 24 });
  if (input !== undefined) {
    child.stdin.end(input);
  }
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", d => { stdout += d; });
  child.stderr.on("data", d => { stderr += d; });
  const code = await new Promise(resolve => child.on("close", resolve));
  if (code) throw new Error(`vercel ${args[0]} failed (${code}): ${stderr.slice(-800)}`);
  return { stdout, stderr };
}

async function build() {
  const { stdout } = await run(process.execPath, ["kit/build-all.mjs", "--env", "prod"], { cwd: ROOT });
  process.stdout.write(stdout);
}

async function deployAll({ setSecrets }) {
  const hosts = {};
  // The five projects do not depend on each other, so they deploy at the same time.
  await Promise.all(sites.map(async site => {
    await vercel(["link", "--yes", "--project", site.project], { cwd: site.dir });
    if (setSecrets) {
      const { stdout: known } = await vercel(["env", "ls"], { cwd: site.dir });
      const secrets = { DESK_SECRET: site.desk && randomBytes(32).toString("base64url"), SITE_AI_KEY: process.env.SITE_AI_KEY };
      for (const [name, input] of Object.entries(secrets)) {
        if (input && !new RegExp(`\\b${name}\\b`).test(known)) await vercel(["env", "add", name, "--environment", "production", "--sensitive"], { cwd: site.dir, input });
      }
    }
    const { stdout, stderr } = await vercel(["deploy", "--prod", "--yes"], { cwd: site.dir });
    const url = (stdout.match(/https:\/\/\S+\.vercel\.app/g) || []).at(-1);
    const inspect = await vercel(["inspect", url], { cwd: site.dir }).catch(e => ({ stdout: "", stderr: String(e) }));
    const aliases = `${inspect.stdout}\n${inspect.stderr}`.match(/https:\/\/[a-z0-9-]+\.vercel\.app/g) || [];
    const production = aliases.find(a => a === `https://${site.project}.vercel.app`)
      || aliases.find(a => a.startsWith(`https://${site.project}`) && !a.includes(url?.split("//")[1]?.split(".")[0] || "~"))
      || aliases[0] || url;
    hosts[site.key] = production;
    console.log(`${site.project}: deployed ${url}, production ${production}`);
    void stderr;
  }));
  return hosts;
}

await build();
// npx installs or updates the CLI on first use. Do that once, before five of them start.
const { stdout: cli } = await vercel(["--version"]);
console.log(`vercel ${cli.trim().split("\n").at(-1)}`);
const first = await deployAll({ setSecrets: true });
const originsPath = path.join(ROOT, "kit/origins.json");
const origins = JSON.parse(await readFile(originsPath, "utf8"));
const changed = Object.entries(first).some(([k, v]) => origins.prod[k] !== v);
if (changed) {
  origins.prod = { ...origins.prod, ...first };
  await writeFile(originsPath, `${JSON.stringify(origins, null, 2)}\n`);
  console.log("Production hosts differ from kit/origins.json: updated it, rebuilding and redeploying.");
  await build();
  await deployAll({ setSecrets: false });
}
await Promise.all(config.desks.map(async desk => {
  const url = `${origins.prod[desk.id]}/${desk.network}`;
  const { stdout } = await run(process.execPath, ["vendor/agentify/scripts/check_partner.mjs", url, "--origin", origins.prod.lostline], { cwd: ROOT }).catch(e => e);
  console.log(`${desk.id}: ${(stdout || "").trim().split("\n").at(-1)}`);
}));
