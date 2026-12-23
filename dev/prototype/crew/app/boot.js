// PROTOTYPE, throwaway. Start: load the state the URL asks for and draw.
load();
U.page = PAGES[qs.get("page")] || /^ws-[a-z]+$/.test(qs.get("page")) ? qs.get("page") : null;
if (PLACES[qs.get("place")]) U.place = qs.get("place");
draw();
document.fonts?.ready.then(() => {
  grow(true);
  edges();
});
requestAnimationFrame(() => requestAnimationFrame(() => (document.documentElement.dataset.ready = "yes")));
