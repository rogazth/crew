// PROTOTYPE, throwaway. Tooltips: words for what has none, a moment after the pointer rests.
let tw,
  tipAt = 0;
function tip(b) {
  clearTimeout(tw);
  const o = $("#tip");
  if (o.dataset.on === "yes") tipAt = performance.now();
  o.dataset.on = "no";
  if (!b) return;
  const n = b.dataset.tip,
    side = !!b.closest("#over .item"),
    tabby = b.matches(".tab") && !b.hasAttribute("data-cut") && !b.hasAttribute("data-pin");
  if (tabby) return;
  tw = setTimeout(
    () => {
      if (!b.isConnected || (U.pop && !b.closest("#over")) || drag || b.getAttribute("aria-expanded") === "true") return;
      o.textContent = n;
      const r = b.getBoundingClientRect(),
        w = $("#win").getBoundingClientRect(),
        up = r.bottom + 34 > w.bottom;
      o.style.left =
        (side
          ? r.right - w.left + 8
          : Math.max(6, Math.min(w.width - o.offsetWidth - 6, r.left - w.left + r.width / 2 - o.offsetWidth / 2))) +
        "px";
      o.style.top =
        (side
          ? r.top - w.top + r.height / 2 - o.offsetHeight / 2
          : up
            ? r.top - w.top - o.offsetHeight - 6
            : r.bottom - w.top + 6) + "px";
      o.dataset.on = "yes";
    },
    b.closest(".faces") || b.dataset.cut === "icon" ? (performance.now() - tipAt < 250 ? 0 : 80) : 420,
  );
}
/* Words come only to a pointer that moves onto a thing. When the page changes under one that rests (a row added, a dialog closed, a list
   scrolled), what lands there waits until the pointer has moved a few pixels; what was showing for the thing that left goes. */
let tipX, tipY, tipWait;
document.addEventListener("mouseover", (e) => {
  const b = e.target.closest?.("#win [title], #win [data-tip]");
  if (b?.title) {
    b.dataset.tip = b.title;
    b.removeAttribute("title");
  }
  if (b === tip.b) return;
  tip.b = b;
  tipWait = null;
  if (b && b.dataset.tip === tip.no) return;
  tip.no = null;
  const rests = tipX === undefined || (e.clientX === tipX && e.clientY === tipY);
  if (b && rests) tipWait = { b, x: e.clientX, y: e.clientY };
  tip(b && rests ? null : b);
});
document.addEventListener(
  "mousemove",
  (e) => {
    tipX = e.clientX;
    tipY = e.clientY;
    if (!tipWait || Math.hypot(tipX - tipWait.x, tipY - tipWait.y) < 4) return;
    const { b } = tipWait;
    tipWait = null;
    if (b === tip.b && b.isConnected) tip(b);
  },
  true,
);
document.addEventListener("mousedown", (e) => {
  tip(null);
  tipWait = null;
  tip.no = e.target.closest?.("[data-tip]")?.dataset.tip;
});
