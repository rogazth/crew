import { ChevronDown, CornerDownRight, FileSpreadsheet, Server, Square, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Face, Kbd, State, Working, cx } from "../../scene/kit";
import { Seg } from "../../ui/ui";
import { AddMenu, FileChip, Fold, LabButton, Me, MenuAsk, OptionChip, Say, Stage, Talk, USUAL, Well, Win, clock, type Options, type Piece } from "./shared";

type Mode = "vacio" | "lineas" | "adjuntos" | "trabaja" | "pregunta";
const MODES: { id: Mode; label: string }[] = [{ id: "vacio", label: "Vacío" }, { id: "lineas", label: "Cuatro líneas" }, { id: "adjuntos", label: "Con adjuntos" }, { id: "trabaja", label: "Trabajando" }, { id: "pregunta", label: "Te pregunta" }];
const Shared = createContext<{ mode: Mode; odd: boolean; n: number }>({ mode: "vacio", odd: false, n: 0 });
function Frame({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>("vacio");
  const [odd, setOdd] = useState(false);
  const [n, setN] = useState(0);
  return (
    <Shared.Provider value={{ mode, odd, n }}>
      <div className="i-control">
        <b>Estado</b>
        <Seg label="Estado" value={mode} options={MODES} onChange={(m) => { setMode(m); setN(n + 1); }} />
        <LabButton on={odd} onClick={() => setOdd(!odd)}>Con una opción distinta</LabButton>
        <LabButton onClick={() => setN(n + 1)}>Reiniciar</LabButton>
      </div>
      {children}
    </Shared.Provider>
  );
}

const LONG = "Two more things before you publish:\nput the almond nougat after the chocolate,\nuse the photo with the window in it,\nand write the prices without the zero at the end.";
const PHOTOS = ["The cardamom buns", "The table by the window", "No photo"];
interface Line { who: "me" | "iris"; text: string }
/** One conversation with Iris: the four composers get the same one and only differ in how they show it. */
function useChat() {
  const { mode } = useContext(Shared);
  const [text, setText] = useState(mode === "lineas" ? LONG : mode === "adjuntos" ? "Use these two" : "");
  const [files, setFiles] = useState(mode === "adjuntos" ? ["window.jpg", "winter-menu.xlsx"] : []);
  const [busy, setBusy] = useState(mode === "trabaja");
  const [queue, setQueue] = useState(mode === "trabaja" ? ["Send it to the printer too"] : []);
  const [ask, setAsk] = useState(mode === "pregunta");
  const [log, setLog] = useState<Line[]>([]);
  const [since, setSince] = useState(72);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setSince((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);
  const say = (t: string) => setLog((l) => [...l, { who: "me", text: t }]);
  const start = () => { setSince(0); setBusy(true); };
  return {
    text, setText, files, busy, queue, ask, log, since,
    drop: (f: string) => setFiles(files.filter((x) => x !== f)),
    unqueue: (i: number) => setQueue(queue.filter((_, k) => k !== i)),
    stop: () => { setBusy(false); setLog((l) => [...l, { who: "iris", text: "Stopped. The 9 photos I placed are saved." }]); },
    send: () => {
      const t = text.trim() || files.join(", ");
      if (busy) setQueue([...queue, t]); else { say(t); start(); }
      setText("");
      setFiles([]);
      setAsk(false);
    },
    answer: (t: string) => { setAsk(false); say(t); start(); },
    finish: () => {
      const [next, ...rest] = queue;
      setLog((l) => [...l, { who: "iris", text: "All 14 photos are in place." }, ...(next ? [{ who: "me" as const, text: next }] : [])]);
      setQueue(rest);
      if (next) setSince(0); else setBusy(false);
    },
  };
}
type Chat = ReturnType<typeof useChat>;

function Question({ c, tight }: { c: Chat; tight?: boolean }) {
  return (
    <div className={tight ? "ix-ask" : "cw-ask"} role="group" aria-label="Question">
      <div className="cw-ask-head"><Face bot="Iris" size={22} /><b>Which photo goes first?</b>{tight && <><span className="cw-grow" /><State of="needs" /></>}</div>
      <div className="ix-replies">{PHOTOS.map((p, i) => <button key={p} type="button" onClick={() => c.answer(p)}><Kbd>{i + 1}</Kbd><span>{p}</span></button>)}</div>
    </div>
  );
}
const Queued = ({ c }: { c: Chat }) => c.queue.map((q, i) => <div key={q + i} className="ix-queued"><span>Queued</span><div className="cw-me">{q}</div><button type="button" className="k-ibtn" aria-label="Remove from the queue" onClick={() => c.unqueue(i)}><X /></button></div>);

/** What is running, tied to the field: a line that opens into the list, or the question that stops everything. */
function Status({ c, others, stop }: { c: Chat; others: string[]; stop: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  if (c.ask) return <div className="ix-line-box" data-ask><Question c={c} tight /></div>;
  const n = others.length + (c.busy ? 1 : 0);
  if (!n && !c.queue.length) return null;
  const main = c.busy ? "Iris is placing photos" : others.includes("otto") ? "Otto is adding supplier costs" : "The menu preview is on";
  return (
    <div className="ix-line-box">
      <button type="button" className="ix-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        {c.busy || others.includes("otto") ? <Working size={14} /> : <Server />}<span>{main}</span>{n > 1 && <small>{n} running</small>}<ChevronDown className="ix-chev" />
      </button>
      <Fold open={open}>
        <ul className="ix-running">
          {c.busy && <li><Face bot="Iris" size={20} /><span>Placing photos</span><small>{clock(c.since)}</small><button type="button" className="k-ibtn" aria-label="Stop Iris" onClick={c.stop}><Square /></button></li>}
          {others.includes("otto") && <li><Face bot="Otto" size={20} /><span>Adding supplier costs</span><small>6m</small><button type="button" className="k-ibtn" aria-label="Stop Otto" onClick={() => stop("otto")}><Square /></button></li>}
          {others.includes("preview") && <li><span className="ix-lead"><Server /></span><span>Menu preview</span><small>2h</small><button type="button" className="k-ibtn" aria-label="Stop the preview" onClick={() => stop("preview")}><Square /></button></li>}
        </ul>
      </Fold>
      {c.queue.map((q, i) => <div key={q + i} className="ix-next"><CornerDownRight /><span>{q}</span><small>Next</small><button type="button" className="k-ibtn" aria-label="Remove from the queue" onClick={() => c.unqueue(i)}><X /></button></div>)}
    </div>
  );
}

function Bench({ quiet, line }: { quiet?: boolean; line?: boolean }) {
  const { mode, odd, n } = useContext(Shared);
  return <Chatting key={`${mode}${odd}${n}`} quiet={quiet} line={line} odd={odd} mode={mode} />;
}
function Chatting({ quiet, line, odd, mode }: { quiet?: boolean | undefined; line?: boolean | undefined; odd: boolean; mode: Mode }) {
  const c = useChat();
  const [o, setO] = useState<Options>(odd ? { ...USUAL, access: "Full access" } : USUAL);
  const [others, setOthers] = useState(["otto", "preview"]);
  const field = useRef<HTMLTextAreaElement>(null);
  const top = (
    <>
      {line && <Status c={c} others={others} stop={(id) => setOthers(others.filter((x) => x !== id))} />}
      {c.files.length > 0 && <div className="ix-files">{c.files.map((f) => <FileChip key={f} name={f} drop={() => c.drop(f)} />)}</div>}
    </>
  );
  const placeholder = c.ask ? (line ? "Or say it your way" : "Answer Iris above, or write here") : c.busy ? "Write the next message" : "Message Iris…";
  return (
    <Stage strip={c.busy ? <LabButton onClick={c.finish}>Iris termina</LabButton> : mode === "trabaja" || mode === "pregunta" ? null : quiet ? <span>Haz clic en el campo para ver las opciones.</span> : null}>
      <Win>
        <Talk turn={c.log.length + c.queue.length} dock={
          <div className={cx("ix-dock", quiet && "ix-dock-quiet")}>
            <Well field={field} quiet={quiet} top={top} value={c.text} onChange={c.setText} onSend={c.send} ready={c.files.length > 0} busy={c.busy} onStop={c.stop} options={o} setOptions={setO} placeholder={placeholder}
              onKey={(e) => { const p = PHOTOS[+e.key - 1]; if (c.ask && !c.text && p) { e.preventDefault(); c.answer(p); } }} />
            {quiet && (
              <div className="ix-below">
                {(["access", "model", "effort"] as const).map((k) => <OptionChip key={k} of={k} value={o} set={setO} odd={o[k] !== USUAL[k]} />)}
                <span className="cw-grow" />
                <AddMenu />
              </div>
            )}
          </div>
        }>
          <MenuAsk />
          <Say><p>The page is ready. 30 of the 32 prices already matched. The other two were out of date on the site, so I used the spreadsheet.</p></Say>
          <div className="cw-file"><span className="cw-file-icon"><FileSpreadsheet /></span><span><b>winter-menu.xlsx</b><small>Saved 2 minutes ago</small></span></div>
          {c.log.map((l, i) => (l.who === "me" ? <Me key={i}>{l.text}</Me> : <Say key={i}><p>{l.text}</p></Say>))}
          {c.ask && !line && <Question c={c} />}
          {c.busy && !line && <div className="cw-now"><Working size={16} /><span>Placing photos</span><time>{clock(c.since)}</time></div>}
          {!line && <Queued c={c} />}
        </Talk>
      </Win>
    </Stage>
  );
}

export const composer: Piece = {
  id: "composer",
  name: "Composer",
  question: "Cuánto se ve alrededor del campo donde escribes, y qué pasa ahí mientras un agente trabaja.",
  pick: ["juntas"],
  why: [
    "Elegiría la cuarta, que une las dos del medio. El modelo y el esfuerzo se cambian pocas veces, así que no merecen verse siempre. Lo que está corriendo cambia a cada rato, y ese sí merece un lugar fijo.",
    "La regla que la hace segura: lo que se sale de lo habitual nunca se esconde. Si alguien dio acceso total, se ve aunque el campo esté quieto. Pruébalo con el botón de arriba.",
    "La fila de opciones tiene su espacio reservado debajo, por eso al aparecer nada se mueve.",
  ],
  cell: 520,
  height: 500,
  Frame,
  alts: [
    { id: "todo", name: "Todo a la vista", bet: "Apuesta a que ver las opciones siempre ahorra buscarlas.", wins: "Cambias de modelo o de esfuerzo en casi cada mensaje.", loses: "Escribes todo el día y cinco controles te acompañan sin que los uses.", from: [{ label: "El composer actual de Crew, y el de Conductor", shot: "calm/conductor-product.png" }], View: () => <Bench /> },
    { id: "callado", name: "Callado", bet: "Apuesta a que las opciones se fijan una vez: aparecen al escribir, o solas si algo no es lo habitual.", wins: "Usas casi siempre lo mismo.", loses: "Alguien nuevo no descubre que se puede elegir el modelo hasta que hace clic.", from: [{ label: "Family muestra cada control cuando hace falta", shot: "calm/family-story.png", url: "https://benji.org/family-values" }], View: () => <Bench quiet /> },
    { id: "linea", name: "Con línea de estado", bet: "Apuesta a que lo que corre y lo que escribes van juntos: se mira y se detiene desde el mismo lugar.", wins: "Hay varios agentes o procesos a la vez.", loses: "Un solo agente y respuestas de diez segundos: la línea aparece y se va.", from: [{ label: "Crew ya tiene dos: el clip de arriba y la línea de abajo. Aquí son una" }, { label: "Claude Code: escribir mientras trabaja pone el mensaje en cola", url: "https://code.claude.com/docs/en/interactive-mode" }], View: () => <Bench line /> },
    { id: "juntas", name: "Callado y con línea", bet: "Apuesta a mostrar lo que cambia y callar lo que no: el estado arriba, las opciones solo cuando toca.", wins: "Es el uso de todos los días, con uno o con cinco agentes.", loses: "Hereda la duda de la segunda: hay que hacer clic para descubrir las opciones.", from: [{ label: "Suma de las dos anteriores" }], View: () => <Bench quiet line /> },
  ],
};
