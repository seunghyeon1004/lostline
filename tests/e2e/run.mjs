// Runs the browser scenarios side by side.
// Usage: node tests/e2e/run.mjs [--env local|prod] [scenario …]
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { startAll } from "../../tools/dev-server.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--env");
const env = at < 0 ? "local" : args.splice(at, 2)[1];
const here = fileURLToPath(new URL("./", import.meta.url));
const files = (await readdir(here)).filter(file => file.endsWith(".test.mjs") && (!args.length || args.some(name => file.startsWith(name))));
const servers = env === "local" ? await startAll() : [];
const child = spawn(process.execPath, ["--test", "--test-timeout=60000", ...files.map(file => here + file)], { stdio: "inherit", env: { ...process.env, LOSTLINE_ENV: env } });
child.on("exit", code => {
  for (const server of servers) server.close();
  process.exit(code);
});
