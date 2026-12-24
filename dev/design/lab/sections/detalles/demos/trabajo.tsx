import { Check, Play, RotateCcw, Square } from "lucide-react";
import { useState } from "react";
import { ProviderMark } from "../../../scene/data";
import { Button, Working } from "../../../scene/kit";
import { Bar, Half, Pair, Piece, useLoop, type Bench } from "../bench";

const STEPS: [string, string, number][] = [
  ["Reading winter-menu.xlsx", "Read winter-menu.xlsx", 2],
  ["Changing the prices", "Changed 14 prices", 3],
  ["Placing the photos", "Placed 3 photos", 3],
  ["Checking it on a phone", "Checked it on a phone", 2.5],
  ["Fixing the header", "Fixed the header", 2.5],
  ["Saving the draft", "Saved the draft", 2],
];
const TOTAL = STEPS.reduce((n, s) => n + s[2], 0);
/** A second here is this many of the agent's. */
const FAST = 18;
const clock = (s: number) => { const t = Math.floor(s * FAST); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
const stepAt = (s: number) => { let sum = 0; const i = STEPS.findIndex(([, , d]) => (sum += d) > s); return i < 0 ? STEPS.length : i; };

type State = "idle" | "running" | "stopped" | "done";
interface Job { state: State; s: number; here: boolean; left: number | null; news: boolean; live?: boolean }
interface Moves { leave: () => void; back: () => void; stop: () => void; resume: () => void; undo: () => void; publish: () => void }

function Side({ good, job, moves }: { good: boolean; job: Job; moves: Moves }) {
  const n = stepAt(job.s);
  const { state, here } = job;
  const mark = state === "running" ? (good ? <time>{Math.min(6, n + 1)} of 6</time> : null) : state === "done" && job.news && good ? <span className="k-state" data-state="needs"><i /></span> : null;
  const ended = state === "stopped" || state === "done";
  return (
    <Half label={good ? "Con pasos, tiempo y resumen" : "Con un spinner"} good={good} height={384}
      out={!here ? (good ? "Desde aquí se ve cómo va" : "Desde aquí no se sabe nada") : state === "idle" ? "Sin empezar" : state === "running" ? "Trabajando" : state === "done" ? "Terminó" : "Interrumpido"}>
      <Piece>
        <div className="d-win" style={{ gridTemplateColumns: "192px 1fr" }}>
          <aside>
            <button type="button" className="cw-row" style={{ padding: "0 8px" }} aria-current={here || undefined} onClick={moves.back}><ProviderMark of="claude" /><span>Winter menu page</span>{mark}</button>
            <button type="button" className="cw-row" style={{ padding: "0 8px" }} aria-current={!here || undefined} onClick={moves.leave}><ProviderMark of="codex" /><span>Reply to suppliers</span></button>
          </aside>
          <main className="d-job">
            {!here ? <><div className="cw-me">Ask Tom if he can bring the oranges on Thursday</div><div className="cw-text"><p>Tom can do Thursday before ten. I told him the side door is open from eight.</p></div></> : <>
              <div className="cw-me">Put the winter prices and photos on the page</div>
              {state !== "idle" && (good ? (
                <>
                  {job.left !== null && ended && <div className="d-since"><span>While you were away</span></div>}
                  <ul className="d-steps">
                    {STEPS.slice(0, ended ? n : n + 1).map(([doing, did], i) => (
                      <li key={did} data-new={job.left !== null && i >= job.left && i < n || undefined}>{i < n ? <Check /> : <Working />}<span>{i < n ? did : doing}</span>{i === n && <time>{Math.min(6, n + 1)} of 6, {clock(job.s)}</time>}</li>
                    ))}
                  </ul>
                  {state === "running" && <div><Button small icon={Square} onClick={moves.stop}>Stop</Button></div>}
                  {state === "stopped" && <div className="d-end"><p>You stopped it at step {n + 1} of 6, after {clock(job.s)}. The {n} finished {n === 1 ? "step is" : "steps are"} kept. Nothing is live.</p><span><Button small kind="primary" onClick={moves.resume}>Continue</Button><Button small onClick={moves.undo}>Undo changes</Button></span></div>}
                  {state === "done" && <div className="d-end"><p>{job.live ? "The page is live at cafenorte.com." : `The draft is ready, in ${clock(TOTAL)}. It isn’t live until you publish it.`}</p>{!job.live && <span><Button small kind="primary" onClick={moves.publish}>Publish</Button><Button small onClick={moves.undo}>Undo changes</Button></span>}</div>}
                </>
              ) : state === "running" ? <><div className="cw-now"><Working size={16} /><span>Working…</span></div><div><Button small icon={Square} onClick={moves.stop}>Stop</Button></div></> : <div className="cw-text"><p>{state === "done" ? "Done." : "Stopped."}</p></div>)}
            </>}
          </main>
        </div>
      </Piece>
    </Half>
  );
}

const FRESH: Job = { state: "idle", s: 0, here: true, left: null, news: false };
function Demo() {
  const [job, setJob] = useState<Job>(FRESH);
  const [run, halt] = useLoop();
  const work = (from: number) => run((ms) => {
    const s = from + ms / 1000;
    const over = s >= TOTAL;
    setJob((j) => ({ ...j, s: Math.min(s, TOTAL), state: over ? "done" : "running", news: over ? !j.here : j.news }));
    return !over;
  });
  const start = () => { setJob({ ...FRESH, state: "running" }); work(0); };
  const moves: Moves = {
    leave: () => setJob((j) => (j.here ? { ...j, here: false, left: j.state === "running" ? stepAt(j.s) : j.left } : j)),
    back: () => setJob((j) => ({ ...j, here: true, news: false })),
    stop: () => { halt(); setJob((j) => ({ ...j, state: "stopped" })); },
    resume: () => { setJob((j) => ({ ...j, state: "running", left: null })); work(job.s); },
    undo: () => setJob(FRESH),
    publish: () => setJob((j) => ({ ...j, live: true })),
  };
  const busy = job.state === "running";
  return (
    <>
      <Bar text="Empieza, vete a “Reply to suppliers”, vuelve cuando quieras y di en qué quedó. Prueba también a pararlo a la mitad.">
        <span className="l-dim l-small">Un segundo aquí son 18 del agente</span>
        <button type="button" className="l-btn d-fixed" data-main onClick={busy ? moves.stop : start}>{busy ? <><Square />Parar</> : job.state === "idle" ? <><Play />Empezar</> : <><RotateCcw />Otra vez</>}</button>
      </Bar>
      <Pair><Side good={false} job={job} moves={moves} /><Side good job={job} moves={moves} /></Pair>
    </>
  );
}

export const trabajo: Bench = {
  id: "trabajo",
  group: "Tiempo y errores",
  name: "Trabajo largo",
  title: "Un trabajo largo que te deja irte",
  why: "Nadie se queda cuatro minutos mirando un spinner. Con un spinner solo, irse obliga a volver a revisar, y al volver hay que leerlo todo para saber qué pasó. Con pasos se ve que avanza, la barra lateral cuenta cómo va sin abrirlo, y al volver un resumen dice qué cambió, cuánto tardó y si te toca hacer algo. Parar conserva lo hecho.",
  number: ["45 s", "dura un turno típico de Claude Code, y los más largos pasan de 45 minutos. Desde 10 s ya conviene mostrar pasos."],
  proof: [
    { kind: "Estudio", says: "Duración real de los turnos, medida por el proveedor.", links: [["Anthropic", "https://www.anthropic.com/research/measuring-agent-autonomy"]] },
    { kind: "Oficio", says: "Dejar salir, y al volver contar qué pasó.", links: [["NN/g", "https://www.nngroup.com/articles/designing-for-waits-and-interruptions/"]] },
  ],
  crew: ["Sí", "Es la pantalla que más se mira en Crew. El orden importa: primero el estado junto al nombre en la barra, después el resumen al volver. Un aviso del sistema, solo si la app no está delante."],
  Demo,
};
