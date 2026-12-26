import { useEffect, useRef } from "react";
import { browserHost } from "../../lib/host";
import { controlsOf } from "../../state/browserControls";
import { pageOf, startBrowser } from "../../state/browserEvents";
import { useLoaded } from "../../state/browserLoaded";
import { PageHolder } from "./PageHolder";
import "../../kit/webIcons";
import "./browser.css";

/** Every page that is loaded, over the window's sides. It is there from the first page to be opened. */
export default function PageLayer() {
  const ids = useLoaded((state) => state.ids);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    startBrowser();
    const node = layer.current!;
    const stops = [letThrough(node), sayPresses(node)];
    return () => stops.forEach((stop) => stop());
  }, []);
  return (
    <div ref={layer} className="pg-layer">
      {ids.map((id) => (
        <PageHolder key={id} id={id} />
      ))}
    </div>
  );
}

/** A page takes every move over it. While a button is held that was pressed outside, it lets them by. */
function letThrough(layer: HTMLElement): () => void {
  const hold = ({ button }: PointerEvent) => {
    if (button === 0) layer.dataset.through = "";
  };
  const release = ({ type, target }: Event) => {
    // A blur of something inside is heard here too.
    if (type !== "blur" || target === window) delete layer.dataset.through;
  };
  window.addEventListener("pointerdown", hold, true);
  for (const end of ["pointerup", "pointercancel", "blur"]) window.addEventListener(end, release, true);
  return () => {
    window.removeEventListener("pointerdown", hold, true);
    for (const end of ["pointerup", "pointercancel", "blur"]) window.removeEventListener(end, release, true);
  };
}

/** Nor does the window hear of a press inside one. It is said again on what holds the page, so a menu closes, and the window knows which side the person is on. */
function sayPresses(layer: HTMLElement): () => void {
  return (
    browserHost()?.onPressed?.((contents) => {
      const id = pageOf(contents);
      const holder = id && layer.querySelector(`[data-page="${id}"]`);
      if (!holder) return;
      controlsOf(id)?.pressed();
      const at = { bubbles: true, cancelable: true, button: 0, detail: 1 };
      holder.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "mouse", isPrimary: true, buttons: 1 }));
      holder.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
      holder.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerType: "mouse", isPrimary: true }));
      holder.dispatchEvent(new MouseEvent("mouseup", at));
      holder.dispatchEvent(new MouseEvent("click", at));
    }) ?? (() => {})
  );
}
