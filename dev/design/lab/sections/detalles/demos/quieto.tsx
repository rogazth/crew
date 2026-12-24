import { FileSpreadsheet, Globe, Play, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProviderMark, SESSIONS } from "../../../scene/data";
import { Working } from "../../../scene/kit";
import { Bar, Half, Pair, Piece, useMechanism, type Bench } from "../bench";

const TABS = [["Winter menu", <ProviderMark key="p" of="claude" />], ["Prices", <FileSpreadsheet key="p" />], ["cafenorte", <Globe key="p" />]] as const;
const num = (n: number) => n.toLocaleString("en-US");

function Side({ good, mech, count }: { good: boolean; mech: boolean; count: number }) {
  const room = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState(0);
  const [over, setOver] = useState(-1);
  const [row, setRow] = useState(-1);
  const [picked, setPicked] = useState(0);
  const rest = useRef<number[]>([]);
  const [push, setPush] = useState<number[]>([]);
  const [most, setMost] = useState(0);
  const swing = useRef([Infinity, -Infinity]);
  const [sway, setSway] = useState(0);

  const lefts = () => [...room.current!.querySelectorAll("[data-tab]")].map((el) => el.getBoundingClientRect().left - room.current!.getBoundingClientRect().left);
  useLayoutEffect(() => { let on = true; void document.fonts.ready.then(() => { if (on) rest.current = lefts(); }); rest.current = lefts(); return () => { on = false; }; }, []);
  // What each neighbour moved from where it was at rest.
  useLayoutEffect(() => {
    const d = lefts().map((x, i) => Math.round(x - (rest.current[i] ?? x)));
    setPush(d);
    setMost((m) => Math.max(m, ...d.map(Math.abs)));
  }, [tab, over]);
  useLayoutEffect(() => {
    if (!count) return;
    const x = room.current!.querySelector("[data-word]")!.getBoundingClientRect().left;
    const s = swing.current;
    s[0] = Math.min(s[0]!, x); s[1] = Math.max(s[1]!, x);
    setSway(Math.round(s[1]! - s[0]!));
  }, [count]);

  const bold = (on: boolean) => (!good && on ? { fontWeight: 650 } : undefined);
  return (
    <Half label={good ? "Con el espacio reservado" : "Cada cosa aparece y empuja"} good={good} bad={most > 0 || sway > 0} height={290}
      out={`Los tabs se movieron ${most ? "hasta " : ""}${most} px. El contador baila ${sway} px`}>
      <Piece>
        <div ref={room} className="d-still">
          <div className="cw-tabs" onPointerLeave={() => setOver(-1)}>
            {TABS.map(([name, icon], i) => (
              <span key={name} data-tab className="cw-tab" data-on={i === tab || undefined} onPointerEnter={(e) => { if (e.pointerType !== "touch") setOver(i); }} onClick={() => setTab(i)} style={{ paddingRight: good ? 5 : 9 }}>
                {icon}<button type="button" className="d-name" style={{ width: "auto", height: "auto", display: "block", opacity: 1, whiteSpace: "nowrap", ...bold(i === tab) }} aria-pressed={i === tab}>{name}</button>
                {(good || i === over) && <span className="d-mini" style={{ opacity: i === over || (good && i === tab) ? 1 : 0 }}><X /></span>}
                {mech && !!push[i] && <em className="d-push">{push[i]! > 0 ? "+" : ""}{push[i]} px</em>}
              </span>
            ))}
          </div>
          <div className="d-list" onPointerLeave={() => setRow(-1)}>
            {SESSIONS.slice(2).map((s, i) => {
              const hot = row === i;
              return (
                <button key={s.title} type="button" className="cw-row" aria-current={i === picked || undefined} style={{ width: "100%", padding: "0 8px" }} onClick={() => setPicked(i)} onFocus={() => setRow(i)} onPointerEnter={(e) => { if (e.pointerType !== "touch") setRow(i); }}>
                  {!good && hot && <i className="d-grip" />}
                  <ProviderMark of={s.provider} /><span style={bold(i === picked)}>{s.title}</span>
                  {good ? <span className="d-slot k-state"><time style={{ opacity: hot ? 0 : 1 }}>{s.when}</time><X style={{ opacity: hot ? 1 : 0 }} /></span> : hot && <><time>{s.when}</time><X /></>}
                </button>
              );
            })}
          </div>
          <div className="cw-now d-count"><Working /><span style={{ flex: "none", fontVariantNumeric: good ? "tabular-nums" : "proportional-nums" }}>{num(118111 + count * 137)}</span><span data-word>tokens</span></div>
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism();
  const [on, setOn] = useState(false);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!on) return;
    let n = 0;
    const t = setInterval(() => { setCount((c) => c + 1); if (++n >= 90) setOn(false); }, 90);
    return () => clearInterval(t);
  }, [on]);
  return (
    <>
      <Bar text="Pasa por encima de los tabs y de las filas, elige otro tab, y echa a correr el contador.">
        <button type="button" className="l-btn d-fixed" onClick={() => setOn(!on)}>{on ? <><Square />Parar</> : <><Play />Correr el contador</>}</button>
        {toggle}
      </Bar>
      <Pair><Side good={false} mech={mech} count={count} /><Side good mech={mech} count={count} /></Pair>
    </>
  );
}

export const quieto: Bench = {
  id: "quieto",
  group: "Forma",
  name: "Nada salta",
  title: "Nada se mueve si no lo moviste tú",
  why: "Apuntas a un tab, aparece su X, los demás se corren y terminas pulsando otra cosa. Lo mismo hacen la negrita al elegir, que es más ancha, y los números, porque el 1 ocupa menos que el 8. Se arregla dejando el hueco desde el principio, marcando lo elegido con fondo en vez de peso, y pidiendo cifras del mismo ancho.",
  number: ["0 px", "de movimiento en los vecinos al pasar, elegir o escribir. Para los números, una línea: `font-variant-numeric: tabular-nums`."],
  proof: [
    { kind: "Guía de plataforma", says: "Un cambio de lugar que nadie pidió cuenta como defecto; el límite de la web es 0,1 de CLS.", links: [["web.dev", "https://web.dev/articles/cls"], ["MDN", "https://developer.mozilla.org/en-US/docs/Web/CSS/font-variant-numeric"]] },
    { kind: "Oficio", says: "Nunca cambiar el peso de la letra al pasar o elegir.", links: [["Rauno", "https://interfaces.rauno.me/"]] },
  ],
  crew: ["Sí", "En la barra lateral la X puede ocupar el sitio de la hora, así no se pierde ni un píxel del nombre. Cifras del mismo ancho en tokens, tiempos, precios y pasos."],
  Demo,
};
