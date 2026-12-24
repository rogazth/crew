import { useEffect, useRef } from "react";
import { rgb } from "../../gfx/dither";
import type { SlotProps, Theme } from "../../types";
import { paint, type Patch, type RGB, type Scene } from "./light";

interface Hour { wall: string; sun: string; amount: number; turn: number; slant: number; at: [number, number]; size: [number, number]; soft: number }
/* The sun moves, so the light changes place, angle, length and hardness. Its colour never leaves neutral: warm is reserved for "you are needed". */
const HOURS: Record<Theme, Record<string, Hour>> = {
  light: {
    manana: { wall: "#dadedf", sun: "#fcfdfc", amount: 0.92, turn: -0.2, slant: 0.42, at: [0.56, 0.4], size: [0.17, 0.33], soft: 17 },
    mediodia: { wall: "#e1e2e1", sun: "#ffffff", amount: 0.95, turn: 0.03, slant: 0.1, at: [0.6, 0.64], size: [0.2, 0.24], soft: 9 },
    tarde: { wall: "#dad8d5", sun: "#fdfaf5", amount: 0.92, turn: 0.24, slant: -0.62, at: [0.64, 0.44], size: [0.23, 0.36], soft: 24 },
    noche: { wall: "#ced2d8", sun: "#e6eaf0", amount: 0.85, turn: -0.12, slant: 0.3, at: [0.7, 0.34], size: [0.13, 0.26], soft: 34 },
  },
  dark: {
    manana: { wall: "#1b1d1f", sun: "#c3ccd2", amount: 0.17, turn: -0.2, slant: 0.42, at: [0.56, 0.4], size: [0.17, 0.33], soft: 17 },
    mediodia: { wall: "#1e1f20", sun: "#d2d4d4", amount: 0.19, turn: 0.03, slant: 0.1, at: [0.6, 0.64], size: [0.2, 0.24], soft: 9 },
    tarde: { wall: "#1e1c1b", sun: "#d6cfc6", amount: 0.16, turn: 0.24, slant: -0.62, at: [0.64, 0.44], size: [0.23, 0.36], soft: 24 },
    noche: { wall: "#14161a", sun: "#aebccf", amount: 0.12, turn: -0.12, slant: 0.3, at: [0.7, 0.34], size: [0.13, 0.26], soft: 34 },
  },
};
const TINT = {
  light: { call: rgb("#ffd49a"), callAmount: 0.92, edge: rgb("#ffffff"), edgeAmount: 1, dusk: rgb("#a8676d"), duskAmount: 0.62 },
  dark: { call: rgb("#f0a24a"), callAmount: 0.36, edge: rgb("#e8eef2"), edgeAmount: 0.6, dusk: rgb("#8c2f38"), duskAmount: 0.6 },
};

/** How much of each sign there is. What waits for you wins: the others stay, but far below. */
const MIX: Record<string, { call: number; work: number; fail: number; day: number; room: number }> = {
  calma: { call: 0, work: 0, fail: 0, day: 1, room: 1 },
  trabajando: { call: 0, work: 1, fail: 0, day: 0.8, room: 0.94 },
  esperan: { call: 1, work: 0.45, fail: 0.28, day: 0.68, room: 0.98 },
  fallo: { call: 0, work: 0.3, fail: 1, day: 0.45, room: 0.97 },
};
/** One turn around the window, in seconds. Slower than you can follow, so it is noticed and never watched. */
const LAP = 26;

/** Where you have to act: the card if it is on screen, else its row, else the way back. */
function target(root: HTMLElement) {
  const box = root.getBoundingClientRect();
  const el = root.querySelector<HTMLElement>(".cw-ask") ?? root.querySelector<HTMLElement>('.cw-row[data-status="needs"]') ?? root.querySelector<HTMLElement>(".cw-side .cw-ws");
  if (!el || !box.width) return null;
  const r = el.getBoundingClientRect();
  const k = box.width / root.offsetWidth;
  return { x: (r.left - box.left) / k, y: (r.top - box.top) / k, w: r.width / k, h: r.height / k, card: el.matches(".cw-ask") };
}
function along(t: number, w: number, h: number): [number, number] {
  let d = (((t % 1) + 1) % 1) * 2 * (w + h);
  if (d < w) return [d, 0];
  if ((d -= w) < h) return [w, d];
  if ((d -= h) < w) return [w - d, h];
  return [0, h - (d - w)];
}

/** Everything the light is doing, as plain numbers, so any change can be crossed half way. */
function aim(root: HTMLElement, w: number, h: number, theme: Theme, view: string, state: string, hour: string): number[] {
  const o = HOURS[theme][hour] ?? HOURS[theme].manana!;
  const t = TINT[theme];
  let m = MIX[state] ?? MIX.esperan!;
  const to = target(root);
  /* You answered: the light stops asking and goes back to saying that there is work going on. */
  if (state === "esperan" && view === "chat" && !to?.card) m = MIX.trabajando!;
  /* A lone component is a small wall: one light is enough, and the edge would fill it. */
  if (root.classList.contains("cw-specimen")) m = to?.card ? { ...MIX.esperan!, work: 0, fail: 0 } : MIX.calma!;
  const reading = view === "start" ? 1 : 0.55;
  const at = to ?? { x: 0, y: h * 0.5, w: 200, h: 30, card: false };
  const call = at.card ? [at.x + at.w * 0.5, at.y + at.h * 0.5, at.w * 0.5 + 44, at.h * 0.5 + 58, 30] : [at.x + at.w * 0.86, at.y + at.h * 0.5, 156, 74, 22];
  return [
    ...rgb(o.wall).map((c) => c * m.room), o.turn, o.slant,
    w * o.at[0], h * o.at[1], w * o.size[0], h * o.size[1], o.soft * (view === "start" ? 1 : 2.4), ...rgb(o.sun), o.amount * m.day * reading,
    ...call, t.callAmount * m.call * (view === "dialog" ? 0.6 : 1),
    t.edgeAmount * m.work, t.duskAmount * m.fail,
  ] as number[];
}
function sceneOf(v: number[], theme: Theme, breath: number, edge: [number, number]): Scene {
  const t = TINT[theme];
  const patch = (i: number, color: RGB, amount: number): Patch => ({ x: v[i]!, y: v[i + 1]!, w: v[i + 2]!, h: v[i + 3]!, soft: v[i + 4]!, color, amount });
  return {
    wall: [v[0]!, v[1]!, v[2]!], turn: v[3]!, slant: v[4]!,
    day: patch(5, [v[10]!, v[11]!, v[12]!], v[13]!),
    call: patch(14, t.call, v[19]! * breath),
    edge: { color: t.edge, amount: v[20]!, x: edge[0], y: edge[1] },
    dusk: { color: t.dusk, amount: v[21]! },
  };
}

export function Wall({ theme, view, variants, live }: SlotProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const now = useRef<number[] | null>(null);
  const state = variants.estado ?? "esperan";
  const hour = variants.hora ?? "manana";
  useEffect(() => {
    const out = ref.current!;
    const root = out.closest<HTMLElement>(".cw-window")!;
    const moves = live && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0, last = 0, stop = false;
    const goal = () => aim(root, out.offsetWidth, out.offsetHeight, theme, view, state, hour);
    const still = () => { if (!stop) { now.current = goal(); paint(out, out.offsetWidth, out.offsetHeight, sceneOf(now.current, theme, 1, along(0.17, out.offsetWidth, out.offsetHeight))); } };
    const loop = (t: number) => {
      frame = 0;
      const gap = t - last;
      if (gap > 31) {
        last = t;
        const to = goal();
        const k = 1 - Math.exp(-Math.min(gap, 100) / 620);
        const v = (now.current ??= to).map((a, i) => a + (to[i]! - a) * k);
        const settled = v.every((a, i) => Math.abs(a - to[i]!) < 0.004 * Math.max(1, Math.abs(to[i]!)));
        now.current = settled ? to : v;
        const s = t / 1000;
        paint(out, out.offsetWidth, out.offsetHeight, sceneOf(now.current, theme, 1 - 0.09 * (1 - Math.cos((s / 9) * Math.PI * 2)), along(0.17 + s / LAP, out.offsetWidth, out.offsetHeight)));
        /* Nobody is working and the light has arrived: nothing moves and nothing is drawn. */
        if (settled && to[19]! < 0.001 && to[20]! < 0.001) return;
      }
      frame = requestAnimationFrame(loop);
    };
    const wake = () => { if (!moves) still(); else if (!frame) frame = requestAnimationFrame(loop); };
    if (now.current === null || !moves) still();
    wake();
    const size = new ResizeObserver(() => { if (now.current) still(); wake(); });
    size.observe(out);
    /* The card leaves when you answer, and travels when you scroll. */
    const changes = new MutationObserver(wake);
    changes.observe(root, { childList: true, subtree: true });
    if (!moves) root.addEventListener("scroll", still, true);
    void document.fonts.ready.then(() => !moves && still());
    return () => { stop = true; cancelAnimationFrame(frame); size.disconnect(); changes.disconnect(); root.removeEventListener("scroll", still, true); };
  }, [theme, view, state, hour, live]);
  return <canvas ref={ref} className="luz-wall" aria-hidden />;
}
