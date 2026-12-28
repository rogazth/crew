import { byMouse } from "../lib/media";

/** A list's one light: it goes from row to row, for the pointer and for the arrows alike. It is put in the list, before its rows. `rows`: the list
 *  is only buttons, and no menu that says which one is lit: those with `data-row` are, under the pointer. */
export function Glide({ rows = false }: { rows?: boolean }) {
  return <i aria-hidden data-glide ref={rows ? followPointer : follow} />;
}

const LIT = "[data-highlighted]:not([data-disabled])";

/** The menu says which row is lit with `data-highlighted`; the light goes to it without anything being drawn again. */
function follow(light: HTMLElement | null, rows = `:scope > ${LIT}`) {
  const list = light?.parentElement;
  if (!light || !list) return;
  const move = () => {
    const row = list.querySelector<HTMLElement>(rows);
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

function followPointer(light: HTMLElement | null) {
  const list = light?.parentElement;
  const stop = follow(light, `[data-row]${LIT}`);
  if (!list || !stop) return;
  let lit: Element | null = null;
  const put = (row: Element | null) => {
    if (row === lit) return;
    lit?.removeAttribute("data-highlighted");
    row?.setAttribute("data-highlighted", "");
    lit = row;
  };
  const over = (event: PointerEvent) => byMouse(event) && put((event.target as Element).closest("[data-row]"));
  const leave = () => put(null);
  list.addEventListener("pointerover", over);
  list.addEventListener("pointerleave", leave);
  return () => {
    stop();
    list.removeEventListener("pointerover", over);
    list.removeEventListener("pointerleave", leave);
  };
}
