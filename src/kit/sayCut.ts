/** A name that is cut is said whole by the pointer over it (`onPointerEnter`); one that is whole is not said twice. `on`: what is under the
 *  pointer, when that is not the name itself. */
export function sayCut(name: HTMLElement, on = name) {
  if (name.scrollWidth > name.clientWidth) on.title = name.textContent;
  else on.removeAttribute("title");
}
