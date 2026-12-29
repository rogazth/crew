/**
 * What a screen looked like as it was left. Two pages are drawn in the same place of the window, so the one that is under is not there: this is what is
 * seen of it while another slides over it. It is no more than its looks, and nothing of it works.
 */
export type Copy = { face: HTMLElement; down: { one: Element; top: number; left: number }[] };

/** What has ever scrolled. Only it is asked where it is, which has the page laid out. */
const scrolled = new WeakSet<EventTarget>();
export function watchScrolls() {
  window.addEventListener("scroll", ({ target }) => target && scrolled.add(target), { capture: true, passive: true });
}

export function copyOf(face: HTMLElement): Copy {
  const was: { at: number; top: number; left: number }[] = [];
  face.querySelectorAll("*").forEach((one, at) => {
    if (scrolled.has(one) && (one.scrollTop || one.scrollLeft)) was.push({ at, top: one.scrollTop, left: one.scrollLeft });
  });
  // Of a chat, what is out of the window is not seen: the copy keeps its room and none of what is in it, which would be laid out again.
  const rows = [...face.querySelectorAll<HTMLElement>(".talk-row")].map((row) => {
    const { top, bottom, height } = row.getBoundingClientRect();
    return bottom < 0 || top > window.innerHeight ? height : null;
  });
  const copy = face.cloneNode(true) as HTMLElement;
  // By their place in it, before anything of the copy is taken out.
  const all = was.length ? copy.querySelectorAll("*") : null;
  const down = was.map(({ at, top, left }) => ({ one: all![at]!, top, left }));
  copy.querySelectorAll<HTMLElement>(".talk-row").forEach((row, at) => {
    const height = rows[at];
    if (height == null) return;
    row.style.height = `${height}px`;
    row.replaceChildren();
  });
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
  for (const { one, top, left } of down) one.scrollTo({ top, left, behavior: "instant" });
}
