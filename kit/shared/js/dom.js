/** Make an element. Its text is set as text, never as HTML. */
export function el(tag, text = "", className = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/** Fill a select with values. An empty value reads "Any". */
export function fillSelect(select, values) {
  select.append(...values.map(value => new Option(value || "Any", value)));
}
