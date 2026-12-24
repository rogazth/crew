import { Copy, MoreHorizontal, Pencil, Pin, Repeat, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProviderMark } from "../../../scene/data";
import { MenuStill, type MenuEntry } from "../../../scene/kit";
import { Seg } from "../../../ui/ui";
import { Bar, Half, Pair, Piece, secs, useLoop, useMotion, type Bench } from "../bench";

const MENU: MenuEntry[] = [{ label: "Rename", icon: Pencil }, { label: "Pin", icon: Pin }, { label: "Copy link", icon: Copy }, "-", { label: "Delete", icon: Trash2, danger: true }];
type Curve = "out" | "linear" | "in";
const CURVES: Record<Curve, { css: string; p: [number, number, number, number]; name: string }> = {
  out: { css: "cubic-bezier(0,.55,.45,1)", p: [0, 0.55, 0.45, 1], name: "ease-out" },
  linear: { css: "linear", p: [0, 0, 1, 1], name: "linear" },
  in: { css: "cubic-bezier(.55,0,1,.45)", p: [0.55, 0, 1, 0.45], name: "ease-in" },
};
const TIMES = ["0", "120", "200", "400"] as const;
type Time = (typeof TIMES)[number];

/** How far along the movement is when a share `x` of its time has gone. */
const W = 490;
export function ease([x1, y1, x2, y2]: [number, number, number, number], x: number) {
  const b = (a: number, c: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * c * t * t * (1 - t) + t ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (b(x1, x2, mid) < x) lo = mid; else hi = mid; }
  return b(y1, y2, (lo + hi) / 2);
}

function Demo() {
  const [move, gate] = useMotion();
  const [time, setTime] = useState<Time>("200");
  const [curve, setCurve] = useState<Curve>("out");
  const [open, setOpen] = useState(false);
  const [dot, setDot] = useState(0);
  const [run, stop] = useLoop();
  const [task, setTask] = useState<{ n: number; ms: number } | null>(null);
  const [log, setLog] = useState<Partial<Record<Time, number>>>({});
  const [work, halt] = useLoop();
  const room = useRef<HTMLDivElement>(null);
  const ms = +time;

  const flip = (to: boolean) => {
    setOpen(to);
    if (!to || !ms || !move) { stop(); setDot(to ? 1 : 0); return; }
    run((t) => { setDot(Math.min(1, t / ms)); return t < ms; });
  };
  // Twenty times: open, wait for it, choose, wait for it to leave. The rest between steps is the same for every duration.
  const twenty = () => {
    if (task) { halt(); setTask(null); setOpen(false); return; }
    const each = 2 * ms + 110;
    let was = false;
    stop();
    setDot(1);
    work((t) => {
      const n = Math.min(20, Math.floor(t / each));
      const now = n < 20 && t - n * each < ms + 60;
      if (now !== was) { was = now; setOpen(now); }
      setTask({ n, ms: Math.min(t, each * 20) });
      if (n < 20) return true;
      setLog((l) => ({ ...l, [time]: each * 20 }));
      setTask(null);
      return false;
    });
  };
  useEffect(() => {
    if (!open || task) return;
    const out = (e: PointerEvent) => { if (!room.current!.contains(e.target as Node)) flip(false); };
    addEventListener("pointerdown", out);
    return () => removeEventListener("pointerdown", out);
  });

  const c = CURVES[curve];
  const seen = ms <= 100 ? 1 : ease(c.p, 100 / ms);
  const most = Math.max(1, ...Object.values(log));
  const tick = task ? `${task.n} de 20, ${secs(task.ms)}` : log[time] ? `Veinte veces: ${secs(log[time]!)}` : "Sin medir todavía";
  return (
    <>
      <Bar text="Abre el menú con cada duración y cada curva. Después hazlo veinte veces a 0 y a 400.">
        {gate}
        <Seg label="Duración" value={time} options={TIMES.map((t) => ({ id: t, label: `${t} ms` }))} onChange={(t) => { setTime(t); flip(false); }} />
        <Seg label="Curva" value={curve} options={(Object.keys(CURVES) as Curve[]).map((k) => ({ id: k, label: CURVES[k].name }))} onChange={(k) => { setCurve(k); flip(false); }} />
        <button type="button" className="l-btn d-fixed" onClick={twenty}>{task ? <><Square />Parar</> : <><Repeat />Hazlo veinte veces</>}</button>
      </Bar>
      <Pair>
        <Half label="El menú" height={296} out={tick}>
          <Piece>
            <div ref={room} className="d-origin" onKeyDown={(e) => { if (e.key === "Escape") flip(false); }}>
              <div className="cw-row" aria-current style={{ width: 230 }}>
                <ProviderMark of="claude" /><span>Winter menu page</span>
                <button type="button" className="k-ibtn" aria-label="More" aria-expanded={open} onClick={() => flip(!open)} style={{ marginRight: -6 }}><MoreHorizontal /></button>
              </div>
              <div className="d-pop" data-open={open} inert={!open} style={{ top: 36, left: 202, "--o": "0% 0%", "--t": `${move ? ms : 0}ms`, "--e": c.css } as React.CSSProperties} onClick={() => flip(false)}><MenuStill items={MENU} width={180} /></div>
            </div>
          </Piece>
        </Half>
        <Half label={`La curva: ${c.name}, ${ms ? `${ms} ms` : "sin animación"}`} height={296} out={ms ? `A los 100 ms ya se movió el ${Math.round(seen * 100)} %` : "A los 0 ms ya está completo"}>
          <div className="d-curve">
            <svg viewBox="0 0 490 190" role="img" aria-label={`Avance de ${c.name} en el tiempo`}>
              <path className="d-axis" d={`M0 20H${W}M0 160H${W}`} />
              {(Object.keys(CURVES) as Curve[]).map((k) => { const [a, b, c2, d] = CURVES[k].p; return <path key={k} className="d-line" data-on={k === curve || undefined} d={`M0 160C${a * W} ${160 - b * 140} ${c2 * W} ${160 - d * 140} ${W} 20`} />; })}
              {ms > 0 && Array.from({ length: Math.round(ms / 16.67) + 1 }, (_, i) => { const x = Math.min(1, (i * 16.67) / ms); return <path key={i} className="d-tick" d={`M${x * W} 166v6`} />; })}
              {ms > 100 && <path className="d-limit" d={`M${(100 / ms) * W} 20V160`} />}
              <circle cx={dot * W} cy={160 - ease(c.p, dot) * 140} r="6" />
              <text x="0" y="13">llegó</text>
              <text x="0" y="187">{ms ? `cada raya es un cuadro de pantalla: ${Math.round(ms / 16.67)} en total` : "aparece en el primer cuadro"}</text>
              {ms > 100 && <text x={(100 / ms) * W} y="13" textAnchor="middle">100 ms</text>}
            </svg>
            <div className="d-bars" role="group" aria-label="Tiempo en hacer veinte veces lo mismo">
              <p>Hacerlo veinte veces, a cada duración</p>
              {TIMES.map((t) => <div key={t}><span>{t} ms</span><i><b style={{ width: `${((log[t] ?? 0) / most) * 100}%` }} /></i><em>{log[t] ? secs(log[t]!) : ""}</em></div>)}
            </div>
          </div>
        </Half>
      </Pair>
    </>
  );
}

export const curva: Bench = {
  id: "curva",
  group: "Movimiento",
  name: "Duración y curva",
  title: "Cuánto dura un menú, y cómo arranca",
  why: "Con ease-in el menú casi no se mueve al principio, que es cuando estás mirando si tu clic sirvió: la misma duración se siente más lenta. Ease-out hace casi todo el camino al inicio y frena al final. Aun así, a la vigésima vez cualquier animación es solo espera. Por eso lo que se usa a cada rato y lo que se hace con el teclado aparece sin animarse.",
  number: ["200 ms", "como techo para menús y paneles, 300 para algo grande y poco frecuente. Cero para lo que se repite todo el día."],
  proof: [
    { kind: "Estudio", says: "Por debajo de 100 ms una respuesta se siente inmediata.", links: [["NN/g", "https://www.nngroup.com/articles/response-times-3-important-limits/"]] },
    { kind: "Guía de plataforma", says: "Sin movimiento en lo que se usa muy seguido.", links: [["Apple", "https://developer.apple.com/design/human-interface-guidelines/motion"]] },
    { kind: "Oficio", says: "Las duraciones no coinciden entre autores: 200, 300 y hasta 500 ms.", links: [["Rauno", "https://interfaces.rauno.me/"], ["Emil Kowalski", "https://emilkowal.ski/ui/you-dont-need-animations"], ["NN/g", "https://www.nngroup.com/articles/animation-duration/"]] },
  ],
  crew: ["Sí", "Cambiar de sesión, de tab y la paleta de comandos: 0 ms. Menús y popovers: 120 con ease-out. Diálogos y paneles: 180 a 200. Nada pasa de 300."],
  Demo,
};
