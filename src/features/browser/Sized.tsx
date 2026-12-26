import type { PointerEvent as Press } from "react";
import { pull, type Held } from "../../kit/pull";
import { draggedTo, type Edge } from "../../lib/browser/size";
import { setSize, sizeOf, useSizes } from "../../state/browserSizes";

const EDGES: readonly Edge[] = ["right", "bottom", "corner"];
const FIT_MS = 160;

/** What a page held to a size is dragged by, around it. For the pointer: with the keys its size is typed (SizeBar.tsx). */
export function Sized({ id }: { id: string }) {
  const on = useSizes((sizes) => id in sizes);
  if (!on) return null;
  const take = (press: Press<HTMLElement>, edge: Edge) => {
    const handle = press.currentTarget;
    const from = { x: press.clientX, y: press.clientY };
    pull(press, handle, () => hold(id, edge, from, handle.closest<HTMLElement>(".pg")!));
  };
  return (
    <div aria-hidden className="pg-frame">
      {EDGES.map((edge) => (
        <span key={edge} data-edge={edge} onPointerDown={(press) => take(press, edge)} />
      ))}
    </div>
  );
}

/** While it is held the page is drawn no smaller nor larger, so its edge stays under the pointer. Let go, it is made to fit again. */
function hold(id: string, edge: Edge, from: { x: number; y: number }, page: HTMLElement): Held {
  const was = sizeOf(id)!;
  const box = page.querySelector<HTMLElement>(".pg-box")!;
  const scaleNow = () => box.getBoundingClientRect().width / box.offsetWidth;
  const scale = scaleNow();
  page.style.setProperty("--fit", `${scale}`);
  return {
    to: (x, y) => setSize(id, draggedTo(was, edge, { x: x - from.x, y: y - from.y }, scale)),
    land: (drop) => {
      if (!drop) setSize(id, was);
      page.style.removeProperty("--fit");
      const fits = scaleNow();
      if (Math.abs(fits - scale) < 0.001 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const timing = { duration: FIT_MS, easing: "ease-out" };
      box.animate({ scale: [scale, fits] }, timing);
      page.querySelector(".pg-frame")?.animate({ scale: [scale / fits, 1] }, timing);
    },
  };
}
