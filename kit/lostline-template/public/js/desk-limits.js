// What a desk's published files may bring into this page. The visitor agreed to one site
// and to one message. But the runtime takes files from any address that a partner's
// manifest names, and it can run a partner's code and call other servers for it. A desk
// needs none of that: its agent only runs the actions of its own site.

/** :raises Error: When a desk's manifest names a file on another site, or brings code. */
export function checkFiles(base, manifest, entry) {
  if (new URL(entry.hocon, `${base}/`).origin !== new URL(base).origin) {
    throw new Error("The desk's agent is on another site, so Lostline did not load it.");
  }
  if (manifest.coded_tools) throw new Error("The desk brings its own code, so Lostline did not load it.");
}

/** :raises Error: When a desk's agent has a tool that is not an action of its own site. */
export function checkNetwork(network) {
  for (const ref of network.getAgentSpec(network.findFrontMan()).tools || []) {
    const { kind, spec } = network.classifyTool(ref);
    if (kind !== "toolbox" || !spec.toolbox.startsWith("website_") || spec.args) {
      throw new Error("The desk's agent wants more than its own site's actions, so Lostline did not start it.");
    }
  }
}
