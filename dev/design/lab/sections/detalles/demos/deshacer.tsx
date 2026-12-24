import { RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProviderMark, type Provider } from "../../../scene/data";
import { Button } from "../../../scene/kit";
import { Bar, Half, many, Pair, Piece, secs, type Bench } from "../bench";

const ALL: [string, Provider][] = [["Winter menu page", "claude"], ["Reply to suppliers", "codex"], ["December invoices", "claude"], ["Booking form error", "grok"], ["Photos for the window", "claude"], ["Opening hours, holidays", "codex"], ["Oven repair quote", "claude"], ["Playlist for Saturdays", "grok"], ["New coffee labels", "codex"], ["Staff rota, January", "claude"]];
/** The question that says something else. Whoever confirms by habit goes past it. */
const ODD = 5;
const USUAL = "Removes its history from this workspace. Can’t be undone.";
const OTHER = "Shared with Nora, who loses her copy too";
const LIFE = 8000;

function Side({ good }: { good: boolean }) {
  const room = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(ALL.map((_, i) => i));
  const [ask, setAsk] = useState<number | null>(null);
  const [gone, setGone] = useState<number[]>([]);
  const [held, setHeld] = useState(false);
  const [sum, setSum] = useState({ clicks: 0, path: 0, ms: 0 });
  const t0 = useRef(0);
  const last = useRef<{ x: number; y: number } | null>(null);
  const spot = useRef(0);
  const done = left.length === 0;
  const running = sum.clicks > 0 && !done;

  const count = () => { const now = performance.now(); setSum((s) => { if (!s.clicks) t0.current = now; return { ...s, clicks: s.clicks + 1, ms: s.clicks ? now - t0.current : 0 }; }); };
  const drop = (i: number) => { spot.current = left.indexOf(i); setLeft(left.filter((x) => x !== i)); if (good) setGone([...gone, i]); };
  const reset = () => { setLeft(ALL.map((_, i) => i)); setGone([]); setAsk(null); setSum({ clicks: 0, path: 0, ms: 0 }); last.current = null; };

  // The next one takes the place of the one that left, for the hand and for the keyboard.
  useEffect(() => {
    if (!sum.clicks || ask !== null) return;
    const bins = room.current!.querySelectorAll<HTMLElement>("[data-bin]");
    (bins[Math.min(spot.current, bins.length - 1)] ?? room.current!.querySelector<HTMLElement>("[data-undo], [data-again]"))?.focus({ preventScroll: true });
  }, [left, ask, sum.clicks]);
  useEffect(() => { if (ask !== null) room.current!.querySelector<HTMLElement>("[data-yes]")?.focus({ preventScroll: true }); }, [ask]);
  useEffect(() => {
    if (!gone.length || held) return;
    const t = setTimeout(() => setGone([]), LIFE);
    return () => clearTimeout(t);
  }, [gone, held]);

  return (
    <Half label={good ? "Borra y deja deshacer" : "Pregunta antes de cada una"} good={good} height={336} bad={!good && done}
      out={sum.clicks ? `${ALL.length - left.length} de 10 en ${secs(sum.ms)}, con ${many(sum.clicks, "clic", "clics")} y ${Math.round(sum.path).toLocaleString("de-DE")} px de cursor` : "Empieza a contar con el primer clic"}>
      <Piece style={{ "--row": "28px" } as React.CSSProperties}>
        <div ref={room} className="d-many" onPointerMove={(e) => { const p = { x: e.clientX, y: e.clientY }; const l = last.current; last.current = p; if (running && l) setSum((s) => ({ ...s, path: s.path + Math.hypot(p.x - l.x, p.y - l.y) })); }} onKeyDown={(e) => { if (e.key === "Escape") setAsk(null); }}>
          <div inert={ask !== null}>
            {left.map((i) => (
              <div key={i} className="cw-row"><ProviderMark of={ALL[i]![1]} /><span>{ALL[i]![0]}</span><button type="button" data-bin className="k-ibtn" style={{ width: 28, marginRight: -6 }} aria-label={`Delete ${ALL[i]![0]}`} onClick={() => { count(); if (good) drop(i); else { spot.current = left.indexOf(i); setAsk(i); } }}><Trash2 /></button></div>
            ))}
            {done && <div className="d-empty">{!good && <p>La sexta pregunta decía otra cosa: “{OTHER}”. Si no la viste, ya sabes por qué preguntar siempre no protege.</p>}<Button data-again icon={RotateCcw} onClick={reset}>Start over</Button></div>}
          </div>
          {ask !== null && (
            <div className="cw-veil">
              <div className="cw-dialog" role="alertdialog" aria-label="Delete session" style={{ width: 340 }}>
                <header><h2>Delete session “{ALL[ask]![0]}”?</h2></header>
                <div className="cw-dialog-body"><p style={{ color: "var(--ink-2)" }}>{10 - left.length === ODD ? `${OTHER}.` : USUAL}</p></div>
                <footer><Button onClick={() => { count(); setAsk(null); }}>Cancel</Button><Button data-yes kind="danger" onClick={() => { count(); drop(ask); setAsk(null); }}>Delete</Button></footer>
              </div>
            </div>
          )}
          {good && gone.length > 0 && (
            <div className="d-toast" role="status" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
              <div className="k-toast"><span>{gone.length === 1 ? `Deleted “${ALL[gone[0]!]![0]}”` : `Deleted ${gone.length} sessions`}</span><Button data-undo small kind="quiet" onClick={() => { count(); setLeft([...left, ...gone].sort((a, b) => a - b)); setGone([]); setHeld(false); }}>Undo</Button></div>
            </div>
          )}
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  return (
    <>
      <Bar text="Borra las diez sesiones de cada lado, a tu ritmo normal. Después usa “Undo” en el de la derecha." />
      <Pair><Side good={false} /><Side good /></Pair>
    </>
  );
}

export const deshacer: Bench = {
  id: "deshacer",
  group: "Tiempo y errores",
  name: "Deshacer",
  title: "Deshacer protege más que preguntar",
  why: "La pregunta aparece siempre igual, así que a las pocas veces ya confirmas sin leer: cuesta el doble de clics y no atrapa el error. Deshacer sirve justo cuando el error se nota, que es después de cometerlo. El aviso dice qué va a devolver y se queda mientras tengas el cursor encima.",
  number: ["Mitad de clics", "y casi nada de recorrido, porque la siguiente fila sube bajo el cursor. El aviso dura 8 s desde el último borrado."],
  proof: [
    { kind: "Oficio", says: "La gente confirma por costumbre, así que el aviso deja de avisar.", links: [["Aza Raskin", "https://alistapart.com/article/neveruseawarning/"]] },
    { kind: "Guía de plataforma", says: "Preguntar solo ante algo poco común que no se puede deshacer.", links: [["Apple", "https://developer.apple.com/design/human-interface-guidelines/alerts"]] },
  ],
  crew: ["Sí", "Hoy borrar una sesión pregunta y no tiene vuelta. Basta con que crewd espere un poco antes de borrar de verdad. La pregunta queda para lo que sí es definitivo: borrar un workspace o un worktree con cambios."],
  Demo,
};
