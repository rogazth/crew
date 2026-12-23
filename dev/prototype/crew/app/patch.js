// PROTOTYPE, throwaway. Drawing: put() writes HTML into a node, changing only what is different.
/* Drawing again changes only what is different: a node that stays keeps its place, its state and its running animations.
   What comes in while you are looking is marked (data-in) and may move; what is there because you went somewhere else is simply there. */
const keyOf = (n) =>
    n.nodeType === 1
      ? n.dataset.k || n.dataset.open || n.dataset.ws || n.dataset.file || n.dataset.b || n.dataset.c || null
      : null,
  like = (a, b) =>
    a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.nodeType !== 1 || a.classList[0] === b.classList[0]);
let tidy;
const enters = (n) => {
  if (n.nodeType === 1) {
    n.dataset.in = "";
    clearTimeout(tidy);
    tidy = setTimeout(() => $$("[data-in]").forEach((e) => e.removeAttribute("data-in")), 500);
  }
  return n;
};
function kids(a, b) {
  const old = [...a.childNodes].filter((n) => !n.classList?.contains("hl")),
    by = new Map(old.filter(keyOf).map((n) => [keyOf(n), n])),
    used = new Set(),
    out = [];
  let i = 0;
  for (const n of [...b.childNodes]) {
    const k = keyOf(n);
    let m = k ? by.get(k) : null;
    if (!k) {
      let j = i;
      while (j < old.length && (used.has(old[j]) || keyOf(old[j]) || !like(old[j], n))) j++;
      if (j < old.length) {
        m = old[j];
        i = j + 1;
      }
    }
    if (m && !used.has(m) && like(m, n)) {
      used.add(m);
      patch(m, n);
      out.push(m);
    } else out.push(enters(n));
  }
  for (const n of old) if (!used.has(n)) n.remove();
  let at = a.firstChild?.classList?.contains("hl") ? a.firstChild.nextSibling : a.firstChild;
  for (const n of out) {
    if (n === at) at = at.nextSibling;
    else a.insertBefore(n, at);
  }
}
function patch(a, b) {
  if (a.nodeType !== 1) {
    if (a.data !== b.data) a.data = b.data;
    return;
  }
  if (a.dataset.c && a.isContentEditable) return;
  for (const { name, value } of [...b.attributes]) {
    if (name === "title" && a.dataset.tip !== undefined) {
      if (a.dataset.tip !== value) a.dataset.tip = value;
    } else if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  }
  for (const { name } of [...a.attributes])
    if (
      !b.hasAttribute(name) &&
      !(name === "data-tip" && b.hasAttribute("title")) &&
      name !== "data-in" &&
      name !== "data-more"
    )
      a.removeAttribute(name);
  if (/^(INPUT|TEXTAREA)$/.test(a.nodeName)) {
    const v = a.nodeName === "INPUT" ? (b.getAttribute("value") ?? "") : b.textContent;
    if (a !== document.activeElement && a.value !== v) a.value = v;
    return;
  }
  if (a.nodeName === "svg") {
    if (a.innerHTML !== b.innerHTML) a.innerHTML = b.innerHTML;
  } else kids(a, b);
}
function put(el, html, key = "") {
  if (!el || (el._h === html && el._k === key)) return false;
  const fresh = el._k !== key || !el.firstChild;
  el._h = html;
  el._k = key;
  if (fresh) {
    el.innerHTML = html;
    el.scrollTop = 0;
  } else {
    const t = document.createElement("template");
    t.innerHTML = html;
    kids(el, t.content);
  }
  return fresh ? "fresh" : "same";
}
