import type { Left } from "../../state/arriving";

/** The page as it is seen now, all but its face, to be laid over what takes its place while it goes. Null when it is not on screen. */
export function leftBehind(page: HTMLElement | null): Left | null {
  const face = page?.querySelector("[data-big-face]");
  // Closed, or under what takes the whole window.
  if (!page || !face || page.closest("[inert]")) return null;
  const { left, top, width, height } = page.getBoundingClientRect();
  const copy = page.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.ariaHidden = "true";
  Object.assign(copy.style, { position: "fixed", left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, pointerEvents: "none" });
  copy.querySelector<HTMLElement>("[data-big-face]")!.style.visibility = "hidden";
  // Out of the document it does not scroll: what is in it is moved as far.
  (copy.firstElementChild as HTMLElement).style.marginTop = `${-page.scrollTop}px`;
  return { face: face.getBoundingClientRect(), page: copy };
}
