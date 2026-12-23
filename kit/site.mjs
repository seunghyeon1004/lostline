// What every Lostline site shares: the runtime, the scripted demo model, the security
// headers and the network build. make-desk.mjs and make-lostline.mjs add the rest.
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SKILL = path.join(ROOT, "vendor/agentify");
const OTARI = "https://api.otari.ai/api/v1";
// Vercel's cache client, which a desk's function shares its demo records through.
const VERCEL_FUNCTIONS = { "@vercel/functions": "4.0.7" };

export function parseArgs(argv) {
  const args = { config: "kit/desks.config.json", origins: "kit/origins.json", env: "local" };
  for (let i = 0; i < argv.length; i += 2) {
    args[argv[i].replace(/^--/, "")] = argv[i + 1];
  }
  return args;
}

export async function readJson(file) {
  return JSON.parse(await readFile(path.resolve(ROOT, file), "utf8"));
}

/** Whether this repo holds a desk's items, and so builds and hosts its site. */
export function hostedHere(desk) {
  return existsSync(path.join(ROOT, `data/inventory/${desk.id}.json`));
}

/** Run a builder's main function when its file is the one that was started. */
export async function runAsScript(url, main) {
  if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(url)) {
    await main(parseArgs(process.argv.slice(2)));
  }
}

/**
 * The manifest's router: without a key, the site's own scripted demo model answers. With a
 * key, the visitor's own provider does.
 */
export function router(origin) {
  return { base_url: `${origin}/api/demo/v1`, mock: true, byok_router: OTARI };
}

/** Fill the {{name}} places in an HTML or SVG template. */
export function fill(text, values) {
  return text.replace(/\{\{(\w+)\}\}/g, (match, key) => {
    if (!(key in values)) throw new Error(`Template value missing: ${key}`);
    return String(values[key]).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  });
}

/**
 * Start a site's folder: its template, the runtime, the shared scripts and styles, and the
 * scripted demo model with its endpoint.
 *
 * :param site: {out, template, values, theme, styles, lib}. lib lists the files from core/
 *   that the site's functions need.
 * :return: The public folder.
 */
export async function startSite({ out, template, values, theme, styles = "", lib }) {
  await rm(out, { recursive: true, force: true });
  const pub = path.join(out, "public");
  await cp(path.join(template, "public"), pub, { recursive: true });
  for (const file of await readdir(pub)) {
    if (/\.(html|svg)$/.test(file)) {
      await writeFile(path.join(pub, file), fill(await readFile(path.join(pub, file), "utf8"), values));
    }
  }
  await cp(path.join(SKILL, "runtime"), path.join(pub, "runtime"), { recursive: true });
  await cp(path.join(ROOT, "kit/shared/js"), path.join(pub, "js"), { recursive: true });
  await cp(path.join(ROOT, "kit/shared/fonts"), path.join(pub, "fonts"), { recursive: true });
  await cp(path.join(ROOT, "core/catalog.js"), path.join(pub, "js/catalog.js"));
  const base = await readFile(path.join(ROOT, "kit/shared/base.css"), "utf8");
  const assistant = await readFile(path.join(SKILL, "templates/assistant.css"), "utf8");
  await writeFile(path.join(pub, "styles.css"), `${base}\n${assistant}\n${styles}\n:root { --brand: ${theme}; }\n#agent-app { --ns-primary: ${theme}; --ns-accent: ${theme}; }\n`);

  await cp(path.join(ROOT, "kit/shared/api"), path.join(out, "api"), { recursive: true });
  await mkdir(path.join(out, "lib"));
  for (const file of new Set(["catalog.js", "words.js", "demo-model.js", ...lib])) {
    await cp(path.join(ROOT, "core", file), path.join(out, "lib", file));
  }
  return pub;
}

/**
 * Write a site's manifest, links and hosting files, then build and check its network with
 * the agentify-website skill's own builder.
 *
 * :param site: {out, project, network, hocon, manifest, partners, openFiles, hasStore}.
 *   partners are the origins whose desks this site may open. openFiles are more public
 *   files that other sites may read.
 * :raises Error: When the builder finds an error or a warning.
 */
export async function finishSite({ out, project, network, hocon, manifest, partners = [], openFiles = [], hasStore = false }) {
  const pub = path.join(out, "public");
  const hoconPath = path.join(pub, `${network}.hocon`);
  const manifestPath = path.join(pub, "agent-manifest.json");
  await writeFile(hoconPath, hocon);
  await writeJson(manifestPath, manifest);
  await writeJson(path.join(pub, "links.json"), { version: 1, networks: { [network]: {} } });
  await writeJson(path.join(out, "vercel.json"), vercelJson({ partners, hasStore, openFiles: [`${network}.network.json`, ...openFiles] }));
  await writeJson(path.join(out, "package.json"), {
    name: project, private: true, type: "module", engines: { node: ">=22" }, ...(hasStore && { dependencies: VERCEL_FUNCTIONS }),
  });
  await writeFile(path.join(out, ".vercelignore"), "node_modules\n.env*\n");

  const build = extra => run(process.execPath, [path.join(SKILL, "scripts/build_network.mjs"), hoconPath, "--manifest", manifestPath, ...extra]).catch(error => error);
  await build([]);
  const checked = await build(["--check"]);
  if (checked.code || /WARNING/.test(checked.stdout)) {
    throw new Error(`The network check failed for ${network}:\n${checked.stdout}\n${checked.stderr}`);
  }
}

function writeJson(file, value) {
  return writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * The hosting config: CORS on the public agent files, and a content security policy.
 *
 * A page runs only this site's own scripts, and Trusted Types keep text from becoming HTML.
 * Requests may go anywhere, because visitors may bring any AI provider. Other sites may not
 * frame the page. They must be able to load bridge/, so it has its own policy.
 */
export function vercelJson({ partners, openFiles, hasStore }) {
  const shared = [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "require-trusted-types-for 'script'",
    "trusted-types agentify-website",
  ];
  const page = [...shared, "connect-src *", "worker-src 'self' blob:", `frame-src ${partners.join(" ") || "'none'"}`, "frame-ancestors 'none'"];
  const policy = (source, directives) => ({ source, headers: [{ key: "Content-Security-Policy", value: directives.join("; ") }] });
  const open = file => ({ source: `/${file}`, headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] });
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    framework: null,
    buildCommand: "",
    installCommand: hasStore ? "npm install --omit=dev" : "",
    outputDirectory: "public",
    headers: [
      { source: "/(.*)", headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
      ] },
      policy("/((?!bridge/|runtime/sandbox-worker).*)", page),
      policy("/bridge/(.*)", shared),
      policy("/runtime/sandbox-worker.js", ["default-src 'none'", "script-src blob:", "connect-src 'none'", "worker-src 'none'"]),
      ...["agent-manifest.json", "links.json", "agent-mcp.json", ".well-known/(.*)", ...openFiles].map(open),
    ],
  };
}
