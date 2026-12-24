import { ImagePlus } from "lucide-react";
import { useState } from "react";
import { Button, Progress } from "../../../scene/kit";
import { Seg } from "../../../ui/ui";
import { Bar, Flip, Half, Pair, Piece, secs, useLoop, useMechanism, type Bench } from "../bench";
import firs from "../../../../art/firs.jpg";
import homer from "../../../../art/homer.jpg";
import sweets from "../../../../art/sweets.jpg";
import winter from "../../../../art/winter.jpg";

const PHOTOS = [sweets, winter, homer, firs];
const WAITS = { "100": "100 ms", "1000": "1 s", "10000": "10 s" };
type Wait = keyof typeof WAITS;
type Way = "spinner" | "skeleton" | "progress" | "optimist";
/** With grace, nothing is said before this; once said, it stays long enough to be read. */
const GRACE = 200, STAY = 400;

const NAMES: Record<Way, string> = { spinner: "Spinner", skeleton: "Skeleton", progress: "Avance real", optimist: "Optimista" };
const SAYS: Record<Way, Record<Wait, [boolean, string]>> = {
  spinner: { "100": [false, "Un parpadeo que solo distrae"], "1000": [true, "Bien: algo pequeño que tarda poco"], "10000": [false, "A los 5 s ya parece colgado"] },
  skeleton: { "100": [false, "Destello gris para nada"], "1000": [true, "Bien: ya se ve qué forma viene"], "10000": [false, "Promete algo que no llega"] },
  progress: { "100": [false, "Nadie alcanza a leerlo"], "1000": [false, "Demasiado para tan poco"], "10000": [true, "Bien: se sabe cuánto falta"] },
  optimist: { "100": [true, "Bien: no hubo espera"], "1000": [true, "Bien: no hubo espera"], "10000": [true, "Bien si casi nunca falla"] },
};

interface Run { ms: number; wait: number; end: number }
type See = "before" | "nothing" | "sign" | "done" | "failed";
/** What each way shows at a moment of the wait. */
function see(way: Way, run: Run | null, grace: boolean, fail: boolean): See {
  if (!run) return "before";
  const { ms, wait } = run;
  if (way === "optimist") return ms < wait ? "sign" : fail ? "failed" : "done";
  const calm = grace && wait <= GRACE;
  const end = grace && !calm ? Math.max(wait, GRACE + STAY) : wait;
  if (ms >= end) return fail ? "failed" : "done";
  return calm || (grace && ms < GRACE) ? "nothing" : "sign";
}

function Side({ way, run, grace, fail, mech, wait, again }: { way: Way; again: () => void; run: Run | null; grace: boolean; fail: boolean; mech: boolean; wait: Wait }) {
  const now = see(way, run, grace, fail);
  const share = run ? Math.min(1, run.ms / run.wait) : 0;
  const n = Math.min(4, Math.floor(share * 4));
  const over = !!run && run.ms >= run.end;
  const quiet = grace && +wait <= GRACE && way !== "optimist";
  const [ok, says] = fail && way === "optimist" ? [false, "Hubo que quitar lo ya mostrado"] : quiet ? [true, "Bien: no hizo falta avisar"] : SAYS[way][wait];
  const pictures = now === "done" || (way === "optimist" && now === "sign");
  const span = Math.max(+wait, 600) * 1.02;
  const from = grace ? GRACE : 0;
  return (
    <Half label={NAMES[way]} height={214} bad={over && !ok} out={over ? says : run ? secs(run.ms) : "Sin empezar"}
      foot={mech && <div className="d-time" data-plain aria-hidden>{run && <>
        <i data-kind={way === "optimist" ? "alive" : "wait"} style={{ width: `${(Math.min(run.ms, run.wait) / span) * 100}%` }} />
        {way !== "optimist" && !quiet && run.ms > from && <i data-kind="sign" style={{ left: `${(from / span) * 100}%`, width: `${((Math.min(run.ms, Math.max(run.wait, grace ? GRACE + STAY : 0)) - from) / span) * 100}%` }} />}
      </>}</div>}>
      <Piece>
        <div className="d-wait">
          <div className="d-photos" data-off={now === "before" || now === "nothing" || undefined}>
            {now === "sign" && way === "spinner" && <span className="d-spin" role="status" aria-label="Loading" />}
            {now === "sign" && way === "skeleton" && PHOTOS.map((p) => <i key={p} className="d-bone" />)}
            {now === "sign" && way === "progress" && <div className="d-real"><Progress label="Upload" value={share * 100} /><span>Adding {Math.min(4, n + 1)} of 4</span></div>}
            {pictures && PHOTOS.map((p, i) => <img key={p} src={p} alt="" data-soft={now === "sign" && i >= n || undefined} />)}
            {now === "failed" && <div className="d-fail"><span>{way === "optimist" ? "The photos were not added" : "Couldn’t add the photos"}</span><Button small onClick={again}>Try again</Button></div>}
          </div>
          <p>Use these four on the page</p>
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [wait, setWait] = useState<Wait>("1000");
  const [grace, setGrace] = useState(false);
  const [fail, setFail] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [mech, toggle] = useMechanism();
  const [loop, stop] = useLoop();
  const go = () => {
    const w = +wait, end = Math.max(w, GRACE + STAY);
    setRun({ ms: 0, wait: w, end });
    loop((ms) => { setRun({ ms: Math.min(ms, end), wait: w, end }); return ms < end; });
  };
  const zero = () => { stop(); setRun(null); };
  return (
    <>
      <Bar text="Añade las fotos con cada demora. La misma señal que ayuda en una estorba en otra.">
        <Seg label="Demora" value={wait} options={(Object.keys(WAITS) as Wait[]).map((id) => ({ id, label: WAITS[id] }))} onChange={(v) => { setWait(v); zero(); }} />
        <button type="button" className="l-btn" data-main onClick={go}><ImagePlus />Añadir las fotos</button>
        <Flip on={grace} set={(v) => { setGrace(v); zero(); }}>Callar los primeros 200 ms</Flip>
        <Flip on={fail} set={(v) => { setFail(v); zero(); }}>Que falle</Flip>
        {toggle}
      </Bar>
      <Pair columns={4}>{(Object.keys(NAMES) as Way[]).map((w) => <Side key={w} way={w} run={run} grace={grace} fail={fail} mech={mech} wait={wait} again={go} />)}</Pair>
    </>
  );
}

export const espera: Bench = {
  id: "espera",
  group: "Tiempo y errores",
  name: "Esperar",
  title: "Qué mostrar mientras algo tarda",
  why: "Una señal responde a una duda, y la duda depende del tiempo. A los 100 ms no hay ninguna, así que mostrar algo solo parpadea. Al segundo la pregunta es “¿me hizo caso?”, y a los diez es “¿cuánto falta?”. El camino optimista muestra el resultado de una vez, pero si falla hay que quitarlo y decirlo: sirve donde casi siempre sale bien.",
  number: ["1 s y 10 s", "Antes de uno, nada. Hasta diez, una señal. Después, avance real o pasos. Y callar 200 ms antes de cualquier señal."],
  proof: [
    { kind: "Estudio", says: "Los límites de 0,1, 1 y 10 segundos para la atención.", links: [["NN/g", "https://www.nngroup.com/articles/response-times-3-important-limits/"]] },
    { kind: "Oficio", says: "Qué señal toca en cada tramo, y cuánto callar antes.", links: [["Skeletons", "https://www.nngroup.com/articles/skeleton-screens/"], ["Progreso", "https://www.nngroup.com/articles/progress-indicators/"], ["Vercel", "https://github.com/vercel-labs/web-interface-guidelines"]] },
  ],
  crew: ["Sí", "Lo local es optimista: renombrar, fijar, mover, enviar un mensaje. Abrir una sesión larga: skeleton con la forma del chat, tras 200 ms de silencio. Subir archivos o instalar algo: avance real."],
  Demo,
};
