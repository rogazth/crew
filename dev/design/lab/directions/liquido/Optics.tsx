import { useEffect, useId, useRef } from "react";
import { useScope } from "../../scene/kit";
import { displacement, rim } from "./lens";

/* What may be glass. The CSS decides what is: `--liq-bend` above 0 on the element, with `--lip` and `--zoom`. */
const PANES = ".cw-side, .cw-panel, .cw-main > .cw-tabs, .cw-composer, .k-menu, .cw-dialog";
const KNOBS = ".k-seg, .k-switch, .k-slider-control";
const SVG = "http://www.w3.org/2000/svg";
/** Time the knob keeps being a lens after the finger leaves: what it takes to arrive to its new place. */
const SETTLE = 340;

/** Measures each pane, draws its map and hangs the filter on it. Nothing runs while nothing changes. */
export function Optics() {
  const { root } = useScope();
  const defs = useRef<SVGSVGElement>(null);
  const uid = useId().replace(/[^a-z0-9]/gi, "");
  useEffect(() => {
    const el = root.current, svg = defs.current;
    if (!el || !svg) return;
    let n = 0, frame = 0;
    const made = new Map<Element, { key: string; filter: SVGFilterElement }>();

    const fit = (on: HTMLElement, w: number, h: number, name: string, from: HTMLElement = on) => {
      const css = getComputedStyle(from), num = (k: string, or: number) => parseFloat(css.getPropertyValue(k)) || or;
      const bend = num("--liq-bend", 0), light = parseFloat(css.getPropertyValue("--light")) || 0;
      const radius = from === el ? 12 : Math.min(parseFloat(css.borderTopLeftRadius) || 0, w / 2, h / 2);
      if (from !== el && radius > 0) on.style.setProperty(`${name}-rim`, rim(Math.round(radius), light)), on.style.setProperty(`${name}-r`, `${Math.round(radius)}`);
      const lens = { w: Math.round(w), h: Math.round(h), radius, lip: num("--lip", 20), bend, zoom: num("--zoom", 1) };
      const key = JSON.stringify(lens), old = made.get(from);
      if (old?.key === key) return;
      if (old) made.delete(from);
      if (!bend || w < 8 || h < 8) return void (on.style.removeProperty(name), old?.filter.remove());
      const { url, scale } = displacement(lens);
      const filter = document.createElementNS(SVG, "filter"), id = `lens-${uid}-${++n}`;
      const set = (node: Element, a: Record<string, string | number>) => (Object.entries(a).forEach(([k, v]) => node.setAttribute(k, `${v}`)), node);
      set(filter, { id, x: 0, y: 0, width: lens.w, height: lens.h, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
      filter.append(
        set(document.createElementNS(SVG, "feImage"), { href: url, x: 0, y: 0, width: lens.w, height: lens.h, preserveAspectRatio: "none", result: "map" }),
        set(document.createElementNS(SVG, "feDisplacementMap"), { in: "SourceGraphic", in2: "map", scale: scale.toFixed(2), xChannelSelector: "R", yChannelSelector: "G" }),
      );
      svg.append(filter);
      made.set(from, { key, filter });
      on.style.setProperty(name, `url(#${id})`);
      old?.filter.remove();
    };

    const sizes = new ResizeObserver(() => ask());
    const seen = new Set<Element>();
    const measure = () => {
      frame = 0;
      const now = new Set<Element>(el.querySelectorAll(PANES));
      for (const p of seen) if (!now.has(p)) seen.delete(p), sizes.unobserve(p), made.get(p)?.filter.remove(), made.delete(p);
      for (const p of now) {
        if (!seen.has(p)) seen.add(p), sizes.observe(p);
        fit(p as HTMLElement, (p as HTMLElement).offsetWidth, (p as HTMLElement).offsetHeight, "--lens");
      }
      const light = parseFloat(getComputedStyle(el).getPropertyValue("--light")) || 0;
      for (const r of [9, 11, 14, 16]) el.style.setProperty(`--rim-${r}`, rim(r, light));
      fit(el, el.offsetWidth, el.offsetHeight, "--lens-window");
    };
    const ask = () => void (frame ||= requestAnimationFrame(measure));
    const changes = new MutationObserver(ask);
    changes.observe(el, { childList: true, subtree: true });
    changes.observe(el, { attributes: true, attributeFilter: ["data-theme", "data-layout", "data-view", "data-side", "data-v-cristal", "data-v-fondo"] });
    sizes.observe(el);
    measure();

    const timers = new Map<Element, number>();
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement, b = t.closest<HTMLElement>(".k-btn, .cw-way, .cw-send");
      if (b) {
        const r = b.getBoundingClientRect();
        b.style.setProperty("--px", `${((e.clientX - r.left) / r.width) * 100}%`), b.style.setProperty("--py", `${((e.clientY - r.top) / r.height) * 100}%`);
      }
      const knob = t.closest<HTMLElement>(KNOBS);
      if (!knob) return;
      const part = knob.querySelector<HTMLElement>(".k-seg-pill, .k-thumb, .k-slider-thumb")!;
      clearTimeout(timers.get(knob));
      knob.dataset.lens = "";
      const css = getComputedStyle(part, "::before");
      const [w, h] = part.matches(".k-seg-pill") ? [part.offsetWidth, part.offsetHeight] : [parseFloat(css.width), parseFloat(css.height)];
      fit(part, w!, h!, "--lens");
      const up = () => {
        removeEventListener("pointerup", up), removeEventListener("pointercancel", up);
        timers.set(knob, window.setTimeout(() => delete knob.dataset.lens, SETTLE));
      };
      addEventListener("pointerup", up), addEventListener("pointercancel", up);
    };
    el.addEventListener("pointerdown", down);
    return () => (cancelAnimationFrame(frame), changes.disconnect(), sizes.disconnect(), el.removeEventListener("pointerdown", down), timers.forEach((t) => clearTimeout(t)), made.forEach((m) => m.filter.remove()));
  }, [root, uid]);
  return <svg ref={defs} className="liq-defs" width="0" height="0" aria-hidden="true" />;
}
