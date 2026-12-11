// Serves every built site on its own local origin, with the same headers as vercel.json
// and the desks' /api/desk function. Binds 127.0.0.1 only.
//
// Usage: node tools/dev-server.mjs [--env local]
// Lostline: http://localhost:8700  Desks: http://127.0.0.1:8701..8704
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = process.argv.includes("--env") ? process.argv[process.argv.indexOf("--env") + 1] : "local";
const origins = JSON.parse(await readFile(path.join(ROOT, "kit/origins.json"), "utf8"))[env];
const config = JSON.parse(await readFile(path.join(ROOT, "kit/desks.config.json"), "utf8"));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".hocon": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8" };
// A dev-only secret, never used in production (Vercel reads DESK_SECRET from its env).
const DEV_SECRET = process.env.DESK_SECRET || "local-dev-secret-not-for-production";
const LOG = process.env.LOSTLINE_DEV_LOG === "1";

function headerRules(vercel) {
  return vercel.headers.map(rule => ({ re: new RegExp(`^${rule.source.replace(/\./g, "\\.").replace("(.*)", ".*")}$`), headers: rule.headers }));
}

export async function startSite({ dir, port, api }) {
  const vercel = JSON.parse(await readFile(path.join(dir, "vercel.json"), "utf8"));
  const rules = headerRules(vercel);
  const pub = path.join(dir, vercel.outputDirectory);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (LOG) console.log(JSON.stringify({ port, method: req.method, path: url.pathname, origin: req.headers.origin || null, auth: Boolean(req.headers.authorization), cookies: (req.headers.cookie || "").split(";").map(c => c.split("=")[0].trim()).filter(Boolean) }));
    if (url.pathname === "/api/desk" && api) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      headers.set("x-real-ip", req.socket.remoteAddress || "local");
      const request = new Request(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
      const response = await api(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    let file = path.normalize(path.join(pub, decodeURIComponent(url.pathname)));
    if (!file.startsWith(pub)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if ((await stat(file)).isDirectory()) file = path.join(file, "index.html");
      const body = await readFile(file);
      const headers = { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" };
      for (const rule of rules) if (rule.re.test(url.pathname)) for (const h of rule.headers) headers[h.key] = h.value;
      headers["Cache-Control"] = "no-store";
      res.writeHead(200, headers);
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    }
  });
  await new Promise(resolve => server.listen(port, "127.0.0.1", resolve));
  return server;
}

export async function startAll() {
  const servers = [];
  const build = path.join(ROOT, "build", env);
  servers.push(await startSite({ dir: path.join(build, "lostline"), port: Number(new URL(origins.lostline).port) }));
  for (const desk of config.desks) {
    const dir = path.join(build, "desks", desk.project);
    const { createDeskHandler } = await import(pathToFileURL(path.join(dir, "lib/desk-api.js")).href);
    const deskConfig = (await import(pathToFileURL(path.join(dir, "lib/desk.js")).href)).default;
    const inventory = (await import(pathToFileURL(path.join(dir, "lib/inventory.js")).href)).default;
    const api = createDeskHandler({ desk: deskConfig, inventory, getSecret: () => DEV_SECRET });
    servers.push(await startSite({ dir, port: Number(new URL(origins[desk.id]).port), api }));
  }
  return servers;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await startAll();
  console.log(`Lostline ${origins.lostline}/`);
  for (const desk of config.desks) console.log(`${desk.short.padEnd(9)} ${origins[desk.id]}/`);
}
