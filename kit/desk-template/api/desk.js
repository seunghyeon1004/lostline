// The desk's serverless function (Vercel, Node.js runtime): POST /api/desk.
// The rules and the private inventory live in ../lib and are bundled only here.
import { createDeskHandler } from "../lib/desk-api.js";
import desk from "../lib/desk.js";
import inventory from "../lib/inventory.js";

const handle = createDeskHandler({ desk, inventory, getSecret: () => process.env.DESK_SECRET || "" });

export function POST(request) {
  return handle(request);
}

export function GET(request) {
  return handle(request);
}
