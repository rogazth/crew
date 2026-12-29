/**
 * What a screen looked like as it was left. Two pages are drawn in the same place of the window, so the one that is under is not there: this is what is
 * seen of it while another slides over it. It is no more than its looks, and nothing of it works.
 */
export type Copy = { face: HTMLElement; down: { at: number; top: number; left: number }[] };

/** What has ever scrolled. Only it is asked where it is, which has the page laid out. */
const scrolled = new WeakSet<EventTarget>();
export function watchScrolls() {
  window.addEventListener("scroll", ({ target }) => target && scrolled.add(target), { capture: true, passive: true });
}

export function copyOf(face: HTMLElement): Copy {
  const down: Copy["down"] = [];
  face.querySelectorAll("*").forEach((one, at) => {
    if (scrolled.has(one) && (one.scrollTop || one.scrollLeft)) down.push({ at, top: one.scrollTop, left: one.scrollLeft });
  });
  const copy = face.cloneNode(true) as HTMLElement;
  // Of a group of them, only one may be on in the whole page.
  copy.querySelectorAll("input[type=radio]").forEach((one) => one.removeAttribute("name"));
  // What it was in the middle of.
  for (const one of [copy, ...copy.querySelectorAll("[data-pass], [data-shown]")]) {
    one.removeAttribute("data-pass");
    one.removeAttribute("data-shown");
  }
  copy.querySelectorAll(".phone-dim").forEach((one) => one.remove());
  copy.removeAttribute("style");
  copy.inert = true;
  copy.ariaHidden = "true";
  copy.dataset.copy = "";
  return { face: copy, down };
}

/** Of one that nothing is known of, as after the page was loaded again: the ground of a page. */
export function blank(): Copy {
  const face = document.createElement("div");
  face.className = "win-main";
  face.ariaHidden = "true";
  face.dataset.copy = "";
  return { face, down: [] };
}

/** At the end of the window: what looks for a part of it finds the one that works. */
export function putIn({ face, down }: Copy, win: Element) {
  win.append(face);
  if (down.length === 0) return;
  const all = face.querySelectorAll("*");
  for (const { at, top, left } of down) all[at]?.scrollTo({ top, left, behavior: "instant" });
}
