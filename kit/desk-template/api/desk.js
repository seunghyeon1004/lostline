// The desk's serverless function (Vercel, Node.js runtime): /api/desk.
// The rules and the private inventory live in ../lib and are bundled only here.
import { createDeskHandler } from "../lib/desk-api.js";
import { DeskStore } from "../lib/desk-store.js";
import desk from "../lib/desk.js";
import inventory from "../lib/inventory.js";
import { sharedCache } from "../lib/shared-cache.js";

const handle = createDeskHandler({
  desk,
  inventory,
  store: new DeskStore(await sharedCache(desk.id)),
  getSecret: () => process.env.DESK_SECRET || "",
});

export const GET = handle;
export const POST = handle;
