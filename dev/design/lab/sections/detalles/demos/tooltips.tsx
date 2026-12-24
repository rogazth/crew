import { Archive, Columns2, Copy, MousePointer2, PanelRight, Pencil, Pin, Share2 } from "lucide-react";
import { useImperativeHandle, useReducer, useRef, useState, type Ref } from "react";
import { ProviderMark } from "../../../scene/data";
import { Seg } from "../../../ui/ui";
import { Bar, Ghost, Half, many, Pair, Piece, secs, useLoop, useMechanism, useTimers, type Bench, type Pt } from "../bench";

const TOOLS = [["Share", Share2], ["Rename", Pencil], ["Pin", Pin], ["Split view", Columns2], ["Copy link", Copy], ["Archive", Archive], ["Show panel", PanelRight]] as const;
const FIRST = 600;
const WARM = 400;
type Mode = "always" | "never" | "group";
type Heat = "cold" | "waiting" | "open" | "cooling";
const SAYS: Record<Heat, string> = { cold: "En frío: el próximo nombre espera 600 ms", waiting: "Esperando 600 ms", open: "En caliente: los vecinos salen al instante", cooling: "Se enfría en 400 ms" };

interface Handle { run: () => void }
function Side({ mode, mech, ref }: { mode: Mode; mech: boolean; ref: Ref<Handle> }) {
  const room = useRef<HTMLDivElement>(null);
  const s = useRef({ at: -1, open: -1, heat: "cold" as Heat, first: true, shown: 0, waited: 0, since: 0, ghost: null as Pt | null });
  const [, paint] = useReducer((n: number) => n + 1, 0);
  const [later, forget] = useTimers();
  const [loop, stop] = useLoop();

  const settle = () => { const v = s.current; if (v.since) v.waited += performance.now() - v.since; v.since = 0; };
  const show = (i: number, first: boolean) => { const v = s.current; settle(); v.open = i; v.heat = "open"; v.first = first; v.shown++; paint(); };
  const enter = (i: number, now = false) => {
    const v = s.current;
    if (i === v.at) return;
    const warm = mode === "group" && (v.heat === "open" || v.heat === "cooling");
    forget();
    settle();
    v.at = i;
    v.open = -1;
    if (now || warm || mode === "never") return show(i, !warm);
    v.heat = "waiting";
    v.since = performance.now();
    later(FIRST, () => show(i, true));
    paint();
  };
  const leave = () => {
    const v = s.current;
    forget();
    settle();
    v.at = -1;
    v.open = -1;
    v.heat = v.heat === "open" || v.heat === "cooling" ? (mode === "group" ? "cooling" : "cold") : "cold";
    if (v.heat === "cooling") later(WARM, () => { v.heat = "cold"; paint(); });
    paint();
  };
  const zero = () => { const v = s.current; v.shown = 0; v.waited = 0; };

  useImperativeHandle(ref, () => ({
    run() {
      forget();
      Object.assign(s.current, { at: -1, open: -1, heat: "cold", since: 0 });
      zero();
      const root = room.current!.getBoundingClientRect();
      const spots = [...room.current!.querySelectorAll("[data-tool]")].map((el) => { const r = el.getBoundingClientRect(); return { x: r.left - root.left + r.width / 2, y: r.top - root.top + r.height / 2 }; });
      // Rests on the first until its name shows, and looks at each of the others for a third of a second.
      loop((ms) => {
        const t = ms - 850;
        const i = t < 0 ? 0 : Math.min(spots.length - 1, 1 + Math.floor(t / 340));
        const k = t < 0 ? 1 : Math.min(1, (t - (i - 1) * 340) / 90);
        const a = spots[Math.max(0, i - 1)]!, b = spots[i]!;
        s.current.ghost = { x: a.x + (b.x - a.x) * k, y: b.y };
        if (k >= 1) enter(i);
        paint();
        if (t > 340 * spots.length + 300) { s.current.ghost = null; leave(); return false; }
        return true;
      });
    },
  }));

  const v = s.current;
  const good = mode === "group";
  return (
    <Half label={good ? "Espera el primero, los vecinos al instante" : mode === "always" ? "Cada uno espera lo suyo" : "Sin espera"} good={good} height={214}
      bad={!good && (v.waited > 1000 || (mode === "never" && v.shown > 1))} out={`Esperaste nombres ${secs(v.waited)}. Salieron ${many(v.shown, "nombre", "nombres")}`}>
      <Piece>
        <div ref={room} className="d-tips">
          <div className="cw-tabs">
            <span className="cw-tab" data-on><ProviderMark of="claude" /><b>Winter menu page</b></span>
            <span className="cw-grow" />
            <div className="d-tools" role="toolbar" aria-label="Session" onPointerEnter={() => { stop(); s.current.ghost = null; if (v.heat === "cold") zero(); }} onPointerLeave={(e) => { if (e.pointerType !== "touch") leave(); }}>
              {TOOLS.map(([label, Icon], i) => (
                <button key={label} type="button" data-tool className="k-ibtn" aria-label={label} style={v.at === i ? { background: "var(--hover)", color: "var(--ink)" } : undefined}
                  onPointerEnter={(e) => { if (e.pointerType !== "touch") enter(i); }} onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) enter(i, true); }} onBlur={() => { if (v.at === i) leave(); }} onClick={() => enter(i, true)}>
                  <Icon />
                  {v.open === i && <span className="k-tip d-tip" role="tooltip" data-first={v.first || undefined} data-end={i > 4 || undefined}>{label}</span>}
                </button>
              ))}
            </div>
          </div>
          <div className="d-lines"><p>The new prices are on the page, with the photos you sent this morning.</p><p>The cardamom bun went up to 4.20. Do you want me to tell the suppliers?</p></div>
          {mech && <div className="d-heat" data-heat={mode === "group" ? v.heat : v.heat === "cooling" ? "cold" : v.heat}><i /><span>{mode === "never" ? "Sin espera: rozar un botón ya lo dispara" : mode === "always" && v.heat === "open" ? "El siguiente vuelve a esperar 600 ms" : SAYS[v.heat]}</span></div>}
          <Ghost at={v.ghost} />
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism();
  const [mode, setMode] = useState<Mode>("always");
  const a = useRef<Handle>(null), b = useRef<Handle>(null);
  return (
    <>
      <Bar text="Busca el botón que divide la pantalla. No sabes cuál es: tendrás que leer nombres.">
        <Seg label="El de la izquierda" value={mode} options={[{ id: "always", label: "Espera en todos" }, { id: "never", label: "Sin espera" }]} onChange={setMode} />
        <button type="button" className="l-btn" onClick={() => { a.current?.run(); b.current?.run(); }}><MousePointer2 />Hazlo por mí</button>
        {toggle}
      </Bar>
      <Pair><Side key={mode} ref={a} mode={mode} mech={mech} /><Side ref={b} mode="group" mech={mech} /></Pair>
    </>
  );
}

export const tooltips: Bench = {
  id: "tooltips",
  group: "Cursor",
  name: "Nombres al pasar",
  title: "El primer nombre espera, los vecinos no",
  why: "Si los nombres salen al instante, cruzar la barra enciende uno tras otro y tapa lo que leías. Si todos esperan, recorrer siete iconos cuesta cuatro segundos de mirar sin que pase nada. Cuando ya te detuviste a leer uno, queda claro que estás leyendo nombres: los siguientes salen de inmediato y sin animación.",
  number: ["600 y 400 ms", "600 para el primero; 400 desde que sales de un botón hasta que la barra se olvida de ti. Son los valores de Base UI. Radix usa 700 y 300."],
  proof: [
    { kind: "Guía de plataforma", says: "Valores por defecto de dos librerías muy usadas.", links: [["Base UI", "https://base-ui.com/react/components/tooltip"], ["Radix", "https://www.radix-ui.com/primitives/docs/components/tooltip"]] },
    { kind: "Oficio", says: "Los vecinos sin espera ni animación.", links: [["Emil Kowalski", "https://emilkowal.ski/ui/7-practical-animation-tips"]] },
  ],
  crew: ["Sí", "Hoy cada nombre espera 400 ms por su cuenta, porque falta el Provider que los agrupa. Es un cambio pequeño en la raíz de la app. En una pantalla táctil no existen, así que un nombre importante no puede vivir solo ahí."],
  Demo,
};
