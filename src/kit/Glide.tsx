/** A list's one light: it goes from row to row, for the pointer and for the arrows alike. It is put in the list, before its rows. */
export function Glide() {
  return <i aria-hidden data-glide ref={follow} />;
}

/** The menu says which row is lit with `data-highlighted`; the light goes to it without anything being drawn again. */
function follow(light: HTMLElement | null) {
  const list = light?.parentElement;
  if (!light || !list) return;
  const move = () => {
    const row = list.querySelector<HTMLElement>(":scope > [data-highlighted]:not([data-disabled])");
    if (!row) return light.removeAttribute("data-on");
    const lit = light.hasAttribute("data-on");
    // The first one lights in its place: there is nowhere to come from.
    if (!lit) light.style.transition = "none";
    light.style.transform = `translateY(${row.offsetTop}px)`;
    light.style.height = `${row.offsetHeight}px`;
    light.style.left = `${row.offsetLeft}px`;
    light.style.width = `${row.offsetWidth}px`;
    if (lit) return;
    void light.offsetHeight;
    light.style.transition = "";
    light.setAttribute("data-on", "");
  };
  const watch = new MutationObserver(move);
  watch.observe(list, { attributeFilter: ["data-highlighted"], childList: true, subtree: true });
  move();
  return () => watch.disconnect();
}
