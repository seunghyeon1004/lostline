// The runtime's chat joins some labels with a middle dot. Lostline's published text
// uses commas instead, so this rewrites those separators as they appear.
const DOT = /\s*·\s*/g;

function fix(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    if (node.nodeValue.includes("·")) node.nodeValue = node.nodeValue.replace(DOT, ", ");
    return;
  }
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeValue.includes("·")) n.nodeValue = n.nodeValue.replace(DOT, ", ");
  }
}

export function keepDotsOut(root = document.body) {
  if (!root) return;
  fix(root);
  new MutationObserver(records => {
    for (const r of records) {
      if (r.type === "characterData") fix(r.target);
      for (const n of r.addedNodes) fix(n);
    }
  }).observe(root, { childList: true, subtree: true, characterData: true });
}
