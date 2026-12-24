import { AppWindow, ArrowRightLeft, ChevronRight, Code, Copy, Globe, Laptop, Monitor, MoreHorizontal, MousePointer2, Pencil, Pin, Server, Terminal, Trash2, type LucideIcon } from "lucide-react";
import { useCallback, useImperativeHandle, useReducer, useRef, type KeyboardEvent, type Ref } from "react";
import { ProviderMark } from "../../../scene/data";
import { Bar, Ghost, Half, many, Pair, Piece, useLoop, useMechanism, useTimers, within, boxIn, type Bench, type Pt } from "../bench";

interface Item { label: string; icon: LucideIcon; sub?: Item[]; danger?: boolean }
const ITEMS: Item[] = [
  { label: "Rename", icon: Pencil },
  { label: "Pin", icon: Pin },
  { label: "Move to", icon: ArrowRightLeft, sub: [{ label: "This computer", icon: Monitor }, { label: "Central", icon: Server }, { label: "Laptop", icon: Laptop }, { label: "Studio", icon: Monitor }] },
  { label: "Open with", icon: AppWindow, sub: [{ label: "Browser", icon: Globe }, { label: "Editor", icon: Code }, { label: "Terminal", icon: Terminal }] },
  { label: "Copy link", icon: Copy },
  { label: "Delete", icon: Trash2, danger: true },
];
/** Past this long without moving, whoever is over an item wants that item. */
const PATIENCE = 300;

const side = (p: Pt, a: Pt, b: Pt) => (a.x - p.x) * (b.y - p.y) - (a.y - p.y) * (b.x - p.x);
export const inside = (p: Pt, a: Pt, b: Pt, c: Pt) => {
  const s = [side(p, a, b), side(p, b, c), side(p, c, a)];
  return s.every((n) => n >= 0) || s.every((n) => n <= 0);
};

interface Handle { run: () => void }
interface World { open: number; hot: number; sub: number; closed: number; trail: Pt[]; cuts: Pt[]; from: Pt | null; ghost: Pt | null; on: string }
const REST: World = { open: -1, hot: -1, sub: -1, closed: 0, trail: [], cuts: [], from: null, ghost: null, on: "Central" };

function Side({ safe, mech, ref }: { safe: boolean; mech: boolean; ref: Ref<Handle> }) {
  const room = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const w = useRef<World>({ ...REST });
  const [, paint] = useReducer((n: number) => n + 1, 0);
  const [later, forget] = useTimers();
  const [loop, stop] = useLoop();

  const items = (of: "main" | "sub") => [...room.current!.querySelectorAll<HTMLElement>(`[data-of="${of}"]`)];
  const over = (of: "main" | "sub", p: Pt) => items(of).findIndex((el) => { const b = boxIn(room.current!, el); return p.x >= b.l && p.x <= b.r && p.y >= b.t && p.y < b.b; });
  /** The two near corners of the submenu: with the cursor, they make the triangle. */
  const corners = (): [Pt, Pt] | null => { if (!popup.current) return null; const b = boxIn(room.current!, popup.current); return [{ x: b.l + 1, y: b.t }, { x: b.l + 1, y: b.b }]; };

  const choose = useCallback((i: number, p: Pt) => {
    const s = w.current;
    if (s.open >= 0 && i !== s.open) { s.closed++; s.cuts.push(p); }
    s.open = ITEMS[i]!.sub ? i : -1;
    s.hot = i;
    s.sub = -1;
    s.from = p;
    paint();
  }, []);

  /** Everything the cursor does goes through here, the real one and the drawn one. */
  const point = useCallback((p: Pt) => {
    const s = w.current;
    s.trail.push(p);
    if (s.trail.length > 240) s.trail.shift();
    forget();
    const inSub = s.open >= 0 ? over("sub", p) : -1;
    const inMain = over("main", p);
    s.sub = inSub;
    if (inSub >= 0) s.from = null;
    else if (inMain >= 0 && inMain !== s.open) {
      const c = corners();
      if (safe && s.open >= 0 && s.from && c && inside(p, s.from, c[0], c[1])) later(PATIENCE, () => choose(inMain, p));
      else choose(inMain, p);
    } else if (inMain >= 0) s.hot = inMain;
    // The corner of the triangle follows the cursor, a few pixels behind, so a shaky hand does not break it.
    if (inSub < 0 && (!s.from || Math.hypot(p.x - s.from.x, p.y - s.from.y) > 3)) s.from = p;
    paint();
  }, [choose, forget, later, safe]);

  const clean = () => { w.current = { ...REST, trail: [], cuts: [], on: w.current.on }; forget(); };
  const pick = (label: string) => { w.current.on = label; w.current.open = -1; w.current.from = null; forget(); paint(); };

  useImperativeHandle(ref, () => ({
    run() {
      clean();
      const rows = items("main").map((el) => boxIn(room.current!, el));
      const from = { x: rows[2]!.l + 58, y: (rows[2]!.t + rows[2]!.b) / 2 };
      const to = { x: rows[2]!.r + 66, y: from.y + (rows[2]!.h) * 3 };
      loop((ms) => {
        const k = Math.min(1, Math.max(0, (ms - 450) / 1000));
        const e = k * k * (3 - 2 * k);
        const p = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
        w.current.ghost = p;
        if (k < 1) point(p);
        if (ms > 2600) { w.current.ghost = null; w.current.from = null; paint(); return false; }
        return true;
      });
    },
  }));

  const key = (e: KeyboardEvent) => {
    const s = w.current;
    const sub = s.open >= 0 ? ITEMS[s.open]!.sub! : [];
    const move = (n: number, d: number, len: number) => (n + d + len) % len;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const d = e.key === "ArrowDown" ? 1 : -1;
      if (s.sub >= 0) s.sub = move(s.sub, d, sub.length);
      else { s.hot = move(s.hot < 0 && d < 0 ? 0 : s.hot, d, ITEMS.length); s.open = -1; }
    } else if ((e.key === "ArrowRight" || e.key === "Enter") && s.sub < 0 && ITEMS[s.hot]?.sub) { s.open = s.hot; s.sub = 0; }
    else if (e.key === "ArrowLeft" || e.key === "Escape") { if (s.sub >= 0) s.sub = -1; else s.open = -1; }
    else if (e.key === "Enter" && s.sub >= 0) { if (s.open === 2) pick(sub[s.sub]!.label); else s.open = -1; s.sub = -1; }
    else return;
    e.preventDefault();
    s.from = null;
    paint();
  };

  const s = w.current;
  const open = s.open >= 0 ? ITEMS[s.open]! : null;
  const c = mech && safe && s.from && s.open >= 0 ? corners() : null;
  const id = safe ? "con" : "sin";
  return (
    <Half label={safe ? "Con triángulo" : "Sin triángulo"} good={safe} bad={s.closed > 0} height={318} out={s.closed ? `El submenú se cerró ${many(s.closed, "vez", "veces")}` : "El submenú no se ha cerrado"}>
      <Piece>
        <div ref={room} className="d-tri" onPointerEnter={(e) => { if (e.pointerType !== "touch") { stop(); clean(); } }} onPointerMove={(e) => { if (e.pointerType !== "touch") point(within(e.currentTarget, e.clientX, e.clientY)); }} onPointerLeave={() => { w.current.from = null; forget(); paint(); }}>
          <div className="cw-row d-tri-row" style={{ width: 268, background: "var(--selected)", color: "var(--ink)" }} aria-hidden><ProviderMark of="claude" /><span>Winter menu page</span><time>on {s.on}</time><MoreHorizontal /></div>
          <div className="k-menu d-tri-menu" role="menu" tabIndex={0} aria-label="Winter menu page" aria-activedescendant={s.sub >= 0 ? `${id}-s${s.sub}` : s.hot >= 0 ? `${id}-m${s.hot}` : undefined} onKeyDown={key} onFocus={(e) => { if (e.currentTarget.matches(":focus-visible") && s.hot < 0) { s.hot = 2; paint(); } }}>
            {ITEMS.map((it, i) => (
              <div key={it.label} id={`${id}-m${i}`} role="menuitem" aria-haspopup={it.sub ? "menu" : undefined} aria-expanded={it.sub ? s.open === i : undefined} data-of="main" className="k-item" data-danger={it.danger || undefined} data-highlighted={s.hot === i ? "" : undefined} onClick={() => { if (it.sub) { s.open = i; s.hot = i; paint(); } }}>
                <it.icon /><span>{it.label}</span>{it.sub && <ChevronRight className="k-item-end" />}
              </div>
            ))}
          </div>
          {open && (
            <div ref={popup} className="k-menu d-tri-sub" role="menu" aria-label={open.label} style={{ top: 48 + s.open * 30 }}>
              {open.sub!.map((it, i) => (
                <div key={it.label} id={`${id}-s${i}`} role="menuitem" data-of="sub" className="k-item" data-highlighted={s.sub === i ? "" : undefined} data-on={s.open === 2 && s.on === it.label || undefined} onClick={() => (s.open === 2 ? pick(it.label) : ((s.open = -1), paint()))}><it.icon /><span>{it.label}</span></div>
              ))}
            </div>
          )}
          <svg className="d-over" aria-hidden>
            {c && <polygon className="d-safe" points={`${s.from!.x},${s.from!.y} ${c[0].x},${c[0].y} ${c[1].x},${c[1].y}`} />}
            {mech && <polyline className="d-trail" points={s.trail.map((p) => `${p.x},${p.y}`).join(" ")} />}
            {mech && s.cuts.map((p, i) => <g key={i} className="d-cut" transform={`translate(${p.x} ${p.y})`}><circle r="7" /><path d="M-2.6-2.6 2.6 2.6M2.6-2.6-2.6 2.6" /></g>)}
          </svg>
          <Ghost at={s.ghost} />
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism(true);
  const a = useRef<Handle>(null), b = useRef<Handle>(null);
  return (
    <>
      <Bar text="Ponte sobre “Move to” y lleva el cursor en diagonal, sin rodeos, hasta “Studio”.">
        <button type="button" className="l-btn" onClick={() => { a.current?.run(); b.current?.run(); }}><MousePointer2 />Hazlo por mí</button>
        {toggle}
      </Bar>
      <Pair><Side ref={a} safe={false} mech={mech} /><Side ref={b} safe mech={mech} /></Pair>
    </>
  );
}

export const triangulo: Bench = {
  id: "triangulo",
  group: "Cursor",
  name: "Submenús",
  title: "El triángulo que mantiene abierto un submenú",
  why: "El camino más corto hasta “Studio” pasa por encima de “Open with” y “Copy link”. Si cada opción que rozas toma el control, el submenú se cierra justo cuando ibas a usarlo, y aprendes a moverte en ángulo recto para no enojarlo. La solución es un triángulo entre el cursor y las dos esquinas cercanas del submenú: mientras avances por dentro, vas hacia allá y nada se cierra.",
  number: ["300 ms", "es lo que se espera si el cursor se detiene dentro del triángulo. Pasado eso, la opción que está debajo sí es la que quieres."],
  proof: [{ kind: "Oficio", says: "Lo hizo famoso el menú de Amazon, y React Aria explica la versión moderna.", links: [["Ben Kamens", "https://bjk5.com/post/44698559168/breaking-down-amazons-mega-dropdown"], ["React Aria", "https://react-aria.adobe.com/blog/creating-a-pointer-friendly-submenu-experience"]] }],
  crew: ["Sí", "Ya viene en los submenús de Base UI, que es lo que usa Crew. Solo hay que evitar submenús hechos a mano. Con el dedo o con flechas no hace falta: ahí se abre al tocar o con la flecha derecha."],
  Demo,
};
