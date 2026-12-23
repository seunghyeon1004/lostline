// Serves every built site on its own local origin, with its functions and with the headers
// from its vercel.json. Binds 127.0.0.1 only.
//
// Usage: node tools/dev-server.mjs [--env local]
// Lostline: http://localhost:8700  Desks: http://127.0.0.1:8701..8704
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hostedHere } from "../kit/site.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = process.argv.includes("--env") ? process.argv[process.argv.indexOf("--env") + 1] : "local";
const origins = JSON.parse(await readFile(path.join(ROOT, "kit/origins.json"), "utf8"))[env];
const config = JSON.parse(await readFile(path.join(ROOT, "kit/desks.config.json"), "utf8"));
const hosted = config.desks.filter(hostedHere);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".hocon": "text/plain; charset=utf-8" };
// A dev-only secret, never used in production (Vercel reads DESK_SECRET from its env).
process.env.DESK_SECRET ||= "local-dev-secret-not-for-production";

/** Run a site's function, as Vercel would: api/<name>.js exports GET or POST. */
async function callFunction(dir, url, req) {
  const file = path.join(dir, `${path.normalize(url.pathname)}.js`);
  if (!await stat(file).catch(() => null)) return new Response("Not found", { status: 404 });
  const handler = (await import(pathToFileURL(file).href))[req.method];
  if (!handler) return new Response("Method not allowed", { status: 405 });
  const chunks = await Array.fromAsync(req);
  const headers = new Headers(Object.entries(req.headers).map(([name, value]) => [name, String(value)]));
  // Two browsers count as two visitors here, so tests can play both.
  headers.set("x-real-ip", `${req.socket.remoteAddress} ${req.headers["user-agent"]}`);
  return handler(new Request(url, { method: req.method, headers, body: req.method === "GET" ? undefined : Buffer.concat(chunks) }));
}

export async function startSite({ dir, port }) {
  const vercel = JSON.parse(await readFile(path.join(dir, "vercel.json"), "utf8"));
  const pub = path.join(dir, vercel.outputDirectory);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (url.pathname.startsWith("/api/")) {
      const response = await callFunction(dir, url, req);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    let file = path.normalize(path.join(pub, decodeURIComponent(url.pathname)));
    try {
      if (!file.startsWith(pub)) throw new Error("outside the site");
      if ((await stat(file)).isDirectory()) file = path.join(file, "index.html");
      const body = await readFile(file);
      const headers = { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" };
      for (const rule of vercel.headers) {
        if (new RegExp(`^${rule.source}$`).test(url.pathname)) for (const { key, value } of rule.headers) headers[key] = value;
      }
      res.writeHead(200, { ...headers, "Cache-Control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    }
  });
  await new Promise(resolve => server.listen(port, "127.0.0.1", resolve));
  return server;
}

export async function startAll() {
  const build = path.join(ROOT, "build", env);
  const sites = [
    { dir: path.join(build, "lostline"), origin: origins.lostline },
    ...hosted.map(desk => ({ dir: path.join(build, "desks", desk.project), origin: origins[desk.id] })),
  ];
  return Promise.all(sites.map(({ dir, origin }) => startSite({ dir, port: Number(new URL(origin).port) })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await startAll();
  console.log(`Lostline ${origins.lostline}/`);
  for (const desk of hosted) console.log(`${desk.short.padEnd(9)} ${origins[desk.id]}/`);
}
