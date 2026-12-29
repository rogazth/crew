const TIMING: KeyframeAnimationOptions = { duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" };
const REST = "translate(0px, 0px) scale(1)";

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Where a picture of that id is on the page now, to come from or go back to. Null when it is out of sight. */
export function placeOnPage(id: string): HTMLElement | null {
  const image = document.querySelector<HTMLElement>(`[data-picture="${CSS.escape(id)}"] img`);
  if (!image) return null;
  const { left, right, top, bottom, width, height } = image.getBoundingClientRect();
  const view = image.closest(".talk-view")?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight);
  const middle = { x: left + width / 2, y: top + height / 2 };
  const seen = middle.x > view.left && middle.x < view.right && middle.y > view.top && middle.y < view.bottom && right > left && bottom > top;
  return seen ? image : null;
}

/** The picture as it lies there: how small, how far, and how much of it that place cuts, from its foot when its head is what shows. */
function asIn(place: HTMLElement, hold: HTMLElement): Keyframe {
  const box = place.getBoundingClientRect();
  const stage = hold.parentElement!.getBoundingClientRect();
  const { objectFit, objectPosition, borderTopLeftRadius } = getComputedStyle(place);
  // Its corners are its own, or those of what cuts it.
  const round = parseFloat(borderTopLeftRadius) || parseFloat(getComputedStyle(place.closest("[data-picture]")!).borderTopLeftRadius) || 0;
  const [across, down] = [box.width / hold.offsetWidth, box.height / hold.offsetHeight];
  const scale = objectFit === "cover" ? Math.max(across, down) : Math.min(across, down);
  const cut = (side: number, whole: number) => Math.max(0, whole - side / scale);
  const [beside, over] = [cut(box.width, hold.offsetWidth) / 2, cut(box.height, hold.offsetHeight)];
  const above = objectPosition.endsWith(" 0%") ? 0 : over / 2;
  const x = box.left + box.width / 2 - stage.left - stage.width / 2;
  const y = box.top + box.height / 2 - stage.top - stage.height / 2 + (over / 2 - above) * scale;
  return {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    clipPath: `inset(${above}px ${beside}px ${over - above}px round ${round / scale}px)`,
    // It has no line of its own there.
    outlineColor: "transparent",
  };
}

/** The one on the page that the moving picture is of, out of sight meanwhile: there is one, and it goes. */
let away: HTMLElement | null = null;
// Not by its opacity, which a tile's picture eases: it would be seen twice as it leaves, and not at all for a moment once it is back.
export function putAway(place: HTMLElement | null) {
  if (away) away.style.visibility = "";
  away = place;
  if (place) place.style.visibility = "hidden";
}

/** Moves the picture. False when another move took its place before it got there. */
async function go(hold: HTMLElement, place: HTMLElement | null, frames: Keyframe[]) {
  putAway(place);
  try {
    await hold.animate(frames, TIMING).finished;
    return true;
  } catch {
    return false;
  }
}

/** Takes the picture from its place on the page to the middle of the window. With no place it comes in where it is. */
export async function grow(hold: HTMLElement, place: HTMLElement | null) {
  if (calm()) return;
  const round = getComputedStyle(hold).borderTopLeftRadius;
  const from = place ? asIn(place, hold) : { transform: "translate(0px, 0px) scale(0.96)", opacity: 0 };
  if (!(await go(hold, place, [from, { transform: REST, ...(place ? { clipPath: `inset(0px 0px 0px round ${round})` } : { opacity: 1 }) }]))) return;
  putAway(null);
  // Zooming is its own from here.
  for (const animation of hold.getAnimations()) animation.cancel();
}

/**
 * Takes it back, from however it was being seen, even on its way here. `gone` takes the viewer away: in the same frame as the one on the
 * page comes back, and not one before or after.
 */
export async function shrink(hold: HTMLElement, place: HTMLElement | null, gone: () => void) {
  if (!calm()) {
    const { transform, clipPath, borderTopLeftRadius: round } = getComputedStyle(hold);
    const from = { transform: transform === "none" ? REST : transform, clipPath: clipPath === "none" ? `inset(0px 0px 0px round ${round})` : clipPath };
    // Read first: without them it is at rest.
    for (const animation of hold.getAnimations()) animation.cancel();
    await go(hold, place, place ? [from, asIn(place, hold)] : [{ transform: from.transform, opacity: 1 }, { opacity: 0 }]);
  }
  gone();
  putAway(null);
}
