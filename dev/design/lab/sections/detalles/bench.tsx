import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { Eye } from "lucide-react";
import { Dressed } from "../../scene/Crew";
import { useLabTheme } from "../../store";
import type { Theme } from "../../types";

export type Kind = "Estudio" | "Guía de plataforma" | "Oficio";
export interface Proof { kind: Kind; says: string; links: [string, string][] }
export interface Bench {
  id: string;
  group: string;
  /** In the index: two or three words. */
  name: string;
  title: string;
  why: string;
  /** The number to remember, and what it counts. */
  number: [string, string];
  proof: Proof[];
  /** Is it worth it in Crew, and why. */
  crew: ["Sí" | "Solo en parte" | "No vale la pena", string];
  Demo: ComponentType;
}

/** What to try, and at its right whatever changes the demo. */
export const Bar = ({ text, children }: { text: ReactNode; children?: ReactNode }) => (
  <div className="d-bar">
    <p>{text}</p>
    <div>{children}</div>
  </div>
);
export const Pair = ({ children, columns }: { children: ReactNode; columns?: number }) => <div className="d-pair" data-columns={columns}>{children}</div>;

/** One side of the comparison. `out` is what was measured, always in the same place so it can be compared by eye. */
export function Half({ label, good, out, bad, height = 300, children, foot }: { label: string; good?: boolean; out?: ReactNode; bad?: boolean; height?: number; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="d-half" data-good={good || undefined}>
      <div className="d-label">{label}</div>
      <div className="d-room" style={{ height }}>{children}</div>
      {foot}
      {out !== undefined && <div className="d-out" data-bad={bad || undefined}>{out}</div>}
    </div>
  );
}

/** The app's own skin around a piece of it. Outside of this, everything is the lab speaking. */
export function Piece({ children, className = "", style, theme }: { children: ReactNode; className?: string; style?: CSSProperties; theme?: Theme }) {
  const lab = useLabTheme();
  return <Dressed theme={theme ?? lab} className={`d-piece ${className}`} style={{ background: "transparent", ...style }}>{children}</Dressed>;
}

export const Flip = ({ on, set, children, icon }: { on: boolean; set: (v: boolean) => void; children: ReactNode; icon?: ReactNode }) => (
  <button type="button" className="l-btn" aria-pressed={on} onClick={() => set(!on)}>{icon}{children}</button>
);
export function useMechanism(initial = false) {
  const [on, set] = useState(initial);
  return [on, <Flip key="mech" on={on} set={set} icon={<Eye />}>Ver el mecanismo</Flip>] as const;
}

/* Reduced motion: a demo about motion stays still until the person asks for it. The answer is one for the whole page. */
const query = matchMedia("(prefers-reduced-motion: reduce)");
const heard = new Set<() => void>();
let played = false;
query.addEventListener("change", () => heard.forEach((l) => l()));
const subscribe = (l: () => void) => (heard.add(l), () => void heard.delete(l));
export function useMotion() {
  const reduced = useSyncExternalStore(subscribe, () => query.matches);
  const on = useSyncExternalStore(subscribe, () => !query.matches || played);
  const gate = reduced ? <Flip on={on} set={(v) => { played = v; heard.forEach((l) => l()); }}>Mover igual</Flip> : null;
  return [on, gate] as const;
}
export const MotionNote = () => {
  const reduced = useSyncExternalStore(subscribe, () => query.matches);
  return reduced ? <p className="d-note">Tu sistema pide menos movimiento, así que estos ejemplos cambian sin moverse. Aquí el movimiento es la lección: “Mover igual” lo enciende solo en esta página.</p> : null;
};

/** Calls `frame` with the ms since it began, until it answers false. Starting again drops the one before. */
export function useLoop() {
  const id = useRef(0);
  const stop = useCallback(() => cancelAnimationFrame(id.current), []);
  useEffect(() => stop, [stop]);
  const run = useCallback((frame: (ms: number) => boolean | void) => {
    stop();
    const t0 = performance.now();
    const step = (now: number) => { if (frame(Math.max(0, now - t0)) !== false) id.current = requestAnimationFrame(step); };
    id.current = requestAnimationFrame(step);
  }, [stop]);
  return [run, stop] as const;
}
/** Timers that die with the demo. */
export function useTimers() {
  const all = useRef(new Set<number>());
  const clear = useCallback(() => { all.current.forEach(clearTimeout); all.current.clear(); }, []);
  useEffect(() => clear, [clear]);
  const later = useCallback((ms: number, fn: () => void) => { const t = window.setTimeout(() => { all.current.delete(t); fn(); }, ms); all.current.add(t); return t; }, []);
  return [later, clear] as const;
}

export interface Pt { x: number; y: number }
/** A drawn cursor, for the demos about the cursor on a screen without one. */
export const Ghost = ({ at }: { at: Pt | null }) => at && (
  <svg className="d-ghost" viewBox="0 0 18 22" style={{ transform: `translate(${at.x}px, ${at.y}px)` }} aria-hidden><path d="M2 1.5v15.2l3.9-3.6 2.6 6 2.7-1.2-2.6-5.8h5.3z" /></svg>
);
export const within = (el: Element, x: number, y: number): Pt => { const r = el.getBoundingClientRect(); return { x: x - r.left, y: y - r.top }; };
/** An element's box, measured from another one. */
export function boxIn(root: Element, el: Element) {
  const a = root.getBoundingClientRect(), b = el.getBoundingClientRect();
  return { l: b.left - a.left, t: b.top - a.top, r: b.right - a.left, b: b.bottom - a.top, w: b.width, h: b.height };
}
export const secs = (ms: number) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
export const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
