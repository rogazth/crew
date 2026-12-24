import { FileSpreadsheet, Globe, Plus, RotateCcw, SquarePen, X } from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";
import { ProviderMark, SESSIONS } from "../../../scene/data";
import { Bar, Half, many, Pair, Piece, useMechanism, within, type Bench, type Pt } from "../bench";

const TABS = [["Winter menu page", <ProviderMark key="p" of="claude" />], ["winter-menu", <FileSpreadsheet key="p" />], ["cafenorte", <Globe key="p" />]] as const;
const MIN = 96, MAX = 220, START = 150;
/** Pressing this close to the line, or to the center of an X, was meant for it. */
const NEAR_LINE = 8, NEAR_X = 13;

function Side({ good, mech }: { good: boolean; mech: boolean }) {
  const room = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(START);
  const [tabs, setTabs] = useState([0, 1, 2]);
  const [on, setOn] = useState(0);
  const [misses, setMisses] = useState<Pt[]>([]);
  const [hits, setHits] = useState(0);
  const [drag, setDrag] = useState(false);
  const line = good ? 12 : 1, box = good ? 24 : 11;

  const press = (e: PointerEvent<HTMLDivElement>) => {
    const p = within(e.currentTarget, e.clientX, e.clientY);
    if ((e.target as Element).closest("[data-hit]")) return setHits((n) => n + 1);
    const crosses = [...e.currentTarget.querySelectorAll("[data-x]")].map((el) => { const r = el.getBoundingClientRect(); return within(e.currentTarget, r.left + r.width / 2, r.top + r.height / 2); });
    if (Math.abs(p.x - wide) <= NEAR_LINE || crosses.some((c) => Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y)) <= NEAR_X)) setMisses((m) => [...m, p]);
  };
  const clamp = (n: number) => Math.round(Math.min(MAX, Math.max(MIN, n)));
  const close = (t: number) => { const rest = tabs.filter((x) => x !== t); setTabs(rest); if (on === t) setOn(rest[0] ?? -1); };
  const total = hits + misses.length;
  return (
    <Half label={good ? "Área de 12 y 24 px" : "Solo lo que se ve"} good={good} bad={misses.length > 0} height={250}
      out={total ? `${many(hits, "acierto", "aciertos")} y ${many(misses.length, "fallo", "fallos")}` : "Sin intentos todavía"}>
      <Piece>
        <div ref={room} className="d-win" onPointerDownCapture={press} style={{ gridTemplateColumns: `${wide}px 1fr` }} data-drag={drag || undefined}>
          <aside>
            <div className="cw-row"><SquarePen /><span>New session</span></div>
            {SESSIONS.slice(0, 5).map((x, i) => <div key={x.title} className="cw-row" aria-current={i === 0 || undefined}><ProviderMark of={x.provider} /><span>{x.title}</span></div>)}
          </aside>
          <main>
            <div className="cw-tabs">
              {tabs.map((t) => (
                <span key={t} className="cw-tab" data-on={t === on || undefined} onClick={() => setOn(t)}>
                  {TABS[t]![1]}<b>{TABS[t]![0]}</b>
                  <span className="d-x" data-x>
                    <X aria-hidden />
                    <button type="button" data-hit aria-label={`Close ${TABS[t]![0]}`} style={{ position: "absolute", inset: (18 - box) / 2, width: box, height: box, opacity: 1, borderRadius: good ? 6 : 2 }} onClick={(e) => { e.stopPropagation(); close(t); }} />
                    {mech && <i className="d-zone" data-good={good || undefined} style={{ inset: (18 - box) / 2 }} />}
                  </span>
                </span>
              ))}
              <button type="button" className="k-ibtn" aria-label="New tab" onClick={() => { setTabs([0, 1, 2]); setOn(0); }}><Plus /></button>
            </div>
            <div className="d-lines"><p>The new prices are on the page, with the photos you sent.</p></div>
          </main>
          <div className="d-split" style={{ left: wide }}><i /></div>
          <div data-hit className="d-grab" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Sidebar width" aria-valuenow={wide} aria-valuemin={MIN} aria-valuemax={MAX}
            style={{ left: wide - (good ? 6 : 0), width: line }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(true); e.preventDefault(); }}
            onPointerMove={(e) => { if (drag) setWide(clamp(within(room.current!, e.clientX, 0).x)); }}
            onPointerUp={() => setDrag(false)} onPointerCancel={() => setDrag(false)}
            onKeyDown={(e) => { const d = { ArrowLeft: -8, ArrowRight: 8 }[e.key]; if (d) { e.preventDefault(); setWide((x) => clamp(x + d)); } }}>
            {mech && <i className="d-zone" data-good={good || undefined} style={{ inset: 0 }} />}
          </div>
          {misses.map((p, i) => <span key={i} className="d-miss" style={{ left: p.x, top: p.y }} />)}
          {(misses.length > 0 || tabs.length < 3) && <button type="button" className="k-btn" data-kind="quiet" data-small style={{ position: "absolute", right: 8, bottom: 8 }} onClick={() => { setMisses([]); setHits(0); setTabs([0, 1, 2]); setOn(0); setWide(START); }}><RotateCcw /><span>Reset</span></button>}
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism();
  return (
    <>
      <Bar text="Arrastra la línea que separa la barra lateral. Después cierra los tabs con su X, rápido.">{toggle}</Bar>
      <Pair><Side good={false} mech={mech} /><Side good mech={mech} /></Pair>
    </>
  );
}

export const area: Bench = {
  id: "area",
  group: "Cursor",
  name: "Área de clic",
  title: "Lo que se toca es más grande que lo que se ve",
  why: "Las dos piezas se dibujan idénticas. En la primera hay que acertarle a una línea de 1 px y a una X de 11, y si fallas la X, el clic cambia de tab: el error además hace algo que no pediste. En la segunda el dibujo sigue fino y el área invisible alrededor hace el trabajo. Los puntos rojos son los clics que fallaron por poco.",
  number: ["24 px", "de lado como mínimo para cualquier cosa que se pueda pulsar, o esa distancia entre centros. Con el dedo, 44."],
  proof: [
    { kind: "Estudio", says: "Ley de Fitts: lo más grande y más cercano se acierta antes y con menos error.", links: [["NN/g", "https://www.nngroup.com/articles/fitts-law/"]] },
    { kind: "Guía de plataforma", says: "El mínimo de 24 px, y el divisor fino con agarre ancho.", links: [["WCAG 2.5.8", "https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html"], ["Apple", "https://developer.apple.com/design/human-interface-guidelines/split-views"]] },
  ],
  crew: ["Sí", "El divisor de la barra ya se agarra desde 12 px. Falta revisar las X de los tabs y los iconos de las filas: 18 px dibujados pueden seguir así si el área llega a 24."],
  Demo,
};
