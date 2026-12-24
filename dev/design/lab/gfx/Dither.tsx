import { useEffect, useRef, type CSSProperties } from "react";
import { createDither, DITHER, loadPicture, type DitherOptions, type Picture } from "./dither";

/**
 * A picture printed through a pattern. Still by default: a pattern that shimmers behind text tires the eye.
 * With `live` it wanders at 12 frames a second, and only while it can be seen.
 */
export function Dither({ src, live = false, className, style, ...patch }: Partial<DitherOptions> & { src: string | Picture; live?: boolean; className?: string; style?: CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const opts = JSON.stringify(patch);
  useEffect(() => {
    // Browsers keep about 16 WebGL contexts alive: previews draw off screen once and keep only the pixels.
    const out = canvas.current!;
    const work = live ? out : document.createElement("canvas");
    if (!live) { work.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;width:${out.offsetWidth}px;height:${out.offsetHeight}px`; out.parentElement!.append(work); }
    let engine: ReturnType<typeof createDither> = null;
    let stop = false, frame = 0, last = 0;
    const o: DitherOptions = { ...DITHER, ...JSON.parse(opts) };
    const paint = (t = 0) => {
      engine?.draw(o, t / 1000);
      if (!live && work.width) { out.width = work.width; out.height = work.height; out.getContext("2d")?.drawImage(work, 0, 0); }
    };
    const moving = live && o.drift > 0 && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const loop = (t: number) => { if (t - last > 83) { last = t; paint(t); } frame = requestAnimationFrame(loop); };
    const ro = new ResizeObserver(() => { if (!live) { work.style.width = `${out.offsetWidth}px`; work.style.height = `${out.offsetHeight}px`; } if (engine && live) paint(last); });
    void (typeof src === "string" ? loadPicture(src) : Promise.resolve(src)).then((pic) => {
      if (stop) return;
      engine = createDither(work);
      engine?.picture(pic);
      paint();
      if (moving) frame = requestAnimationFrame(loop);
      if (!live) { engine?.dispose(); work.remove(); }
      else ro.observe(out);
    });
    return () => { stop = true; cancelAnimationFrame(frame); ro.disconnect(); if (!live) work.remove(); };
  }, [src, live, opts]);
  return <canvas key={live ? "gl" : "2d"} ref={canvas} className={className} style={{ width: "100%", height: "100%", display: "block", ...style }} aria-hidden />;
}
