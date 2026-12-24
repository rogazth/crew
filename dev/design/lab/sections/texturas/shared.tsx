import { useState, type PointerEvent, type ReactNode } from "react";
import firs from "../../../art/firs.jpg";
import fleecy from "../../../art/fleecy.jpg";
import heade from "../../../art/heade.jpg";
import homer from "../../../art/homer.jpg";
import pink from "../../../art/pink.jpg";
import storm from "../../../art/storm.jpg";
import winter from "../../../art/winter.jpg";

export const PICTURES: [string, string][] = [["Nubes", firs], ["Ocaso", winter], ["Mar", homer], ["Rosa", pink], ["Costa", storm], ["Campo", fleecy], ["Bahía", heade]];

/** The paintings, and one more: theirs. It never leaves the browser. */
export function Pictures({ value, onChange }: { value: string; onChange: (src: string) => void }) {
  const [own, setOwn] = useState<string>();
  return (
    <div className="t-pics" role="group" aria-label="Imagen">
      {[...PICTURES, ...(own ? [["Tuya", own] as [string, string]] : [])].map(([name, src]) => <button key={src} type="button" title={name} aria-label={name} aria-pressed={src === value} style={{ backgroundImage: `url("${src}")` }} onClick={() => onChange(src)} />)}
      <label title="Usar una imagen tuya">Subir<input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; const url = URL.createObjectURL(f); setOwn(url); onChange(url); }} /></label>
    </div>
  );
}

export const Chips = <T extends string>({ label, options, value, onPick }: { label: string; options: { id: T; label: string }[]; value?: T | undefined; onPick: (id: T) => void }) => (
  <div className="t-chips" role="group" aria-label={label}>{options.map((o) => <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onPick(o.id)}>{o.label}</button>)}</div>
);

export const Bench = ({ top, stage, children }: { top: ReactNode; stage: ReactNode; children: ReactNode }) => (
  <div className="t-bench"><div className="t-view"><div className="t-top">{top}</div><div className="t-stage">{stage}</div></div><aside className="t-panel">{children}</aside></div>
);

/* WCAG contrast, from sRGB bytes. */
const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const luminance = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export const bytes = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** Drag something around its parent, in percent. */
export function useDrag(x0: number, y0: number) {
  const [at, set] = useState({ x: x0, y: y0 });
  const props = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => e.currentTarget.setPointerCapture(e.pointerId),
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const box = e.currentTarget.parentElement!.getBoundingClientRect();
      set((p) => ({ x: Math.min(80, Math.max(0, p.x + (e.movementX / box.width) * 100)), y: Math.min(80, Math.max(0, p.y + (e.movementY / box.height) * 100)) }));
    },
  };
  return { at, props };
}
