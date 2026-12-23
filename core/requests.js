// What a site's functions know about who sent a request.
import { createHmac } from "node:crypto";

/** Whether a page of another site sent it. The browser says so, and the page cannot change it. */
export function isFromAnotherSite(request) {
  return request.headers.get("sec-fetch-site") === "cross-site";
}

/**
 * A key for one visitor, made from their address and the site's secret. Without the secret
 * nobody can tell the address from the key, so the address is kept nowhere.
 *
 * :param request: The request.
 * :param secret: The site's secret.
 * :return: A short hash.
 */
export function visitorKey(request, secret = "") {
  const address = request.headers.get("x-real-ip")
    || String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim()
    || "local";
  return createHmac("sha256", secret).update(address).digest("hex").slice(0, 16);
}
