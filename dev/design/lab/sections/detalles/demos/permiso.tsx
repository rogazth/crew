import { Check, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Face } from "../../../scene/kit";
import { Bar, Half, many, Pair, Piece, secs, useLoop, useMechanism, type Bench } from "../bench";
import firs from "../../../../art/firs.jpg";
import fleecy from "../../../../art/fleecy.jpg";
import heade from "../../../../art/heade.jpg";
import homer from "../../../../art/homer.jpg";
import pink from "../../../../art/pink.jpg";
import storm from "../../../../art/storm.jpg";
import sweets from "../../../../art/sweets.jpg";
import winter from "../../../../art/winter.jpg";

const PHOTOS = [sweets, winter, homer, firs, pink, storm, heade, fleecy, sweets, winter, homer, firs];
const GUARD = 500;
type End = { did: "yes" | "no"; ms: number } | null;

function Side({ good, mech }: { good: boolean; mech: boolean }) {
  const [n, setN] = useState(0);
  const [at, setAt] = useState(6);
  const [ask, setAsk] = useState(false);
  const [end, setEnd] = useState<End>(null);
  const [wait, setWait] = useState(0);
  const [hits, setHits] = useState<number[]>([]);
  const born = useRef(0), clear = useRef(0);
  const [run, stop] = useLoop();

  // The person's hand has a rhythm of its own by the time this arrives.
  const keep = () => { const next = n + 1; setN(next); if (next === at) { setAsk(true); born.current = performance.now(); setHits([]); if (good) hold(); } };
  const hold = () => { clear.current = performance.now() + GUARD; setWait(1); run(() => { const left = clear.current - performance.now(); setWait(Math.max(0, left / GUARD)); return left > 0; }); };
  const answer = (did: "yes" | "no") => {
    const ms = performance.now() - born.current;
    // A click that comes this soon was for what was here before. While they keep coming, it keeps waiting.
    if (good && performance.now() < clear.current) { setHits((h) => [...h, ms]); hold(); return; }
    setAsk(false);
    setEnd({ did, ms });
  };
  const again = () => { stop(); setN(0); setAt(5 + Math.floor(Math.random() * 4)); setAsk(false); setEnd(null); setHits([]); setWait(0); };
  useEffect(() => { for (const p of PHOTOS) new Image().src = p; }, []);

  const late = end && end.ms < 500;
  const shut = good && wait > 0;
  return (
    <Half label={good ? "Con guarda y con nombre" : "Aparece y ya está activo"} good={good} height={336} bad={!!late}
      out={end ? (end.did === "yes" ? `${good ? "Lo publicaste" : "Aceptaste publicar"} a los ${end.ms < 1000 ? `${Math.round(end.ms)} ms` : secs(end.ms)}${late ? ". Nadie lee tan rápido" : ""}` : "Dijiste que no")
        : hits.length ? `No contó ${many(hits.length, "clic que venía", "clics que venían")} de antes` : ask ? "La pregunta está en pantalla" : `Foto ${Math.min(n + 1, 12)} de 12`}>
      <Piece>
        <div className="d-choose">
          <div className="d-photo" style={{ backgroundImage: `url(${PHOTOS[Math.min(n, 11)]})` }} />
          {end ? (
            <div className="cw-ask d-ask"><div className="cw-ask-head">{end.did === "yes" ? <><Check /><b>cafenorte.com is live</b></> : <b>Not published</b>}</div><div className="cw-ask-foot"><Button icon={RotateCcw} onClick={again}>Start over</Button></div></div>
          ) : ask ? (
            <div className="cw-ask d-ask" role="alertdialog" aria-label="Permission">
              {good
                ? <><div className="cw-ask-head"><Face bot="Iris" size={22} /><b>Iris wants to publish cafenorte.com</b></div><dl><div><dt>Changes</dt><dd>1 page, {n} photos</dd></div><div><dt>Visible to</dt><dd>Everyone</dd></div></dl></>
                : <><div className="cw-ask-head"><b>Permission required</b></div><p style={{ color: "var(--ink-2)" }}>The agent wants to run a tool. Continue?</p></>}
              {mech && good && <div className="d-guard" aria-hidden><i style={{ width: `${wait * 100}%` }} /><span>{shut ? `Guarda: ${Math.ceil(wait * GUARD)} ms sin clics para activarse` : "Activo"}</span></div>}
              <div className="cw-ask-foot"><span className="cw-grow" /><Button kind="quiet" onClick={() => answer("no")}>{good ? "Don’t publish" : "Cancel"}</Button>
                <Button kind="primary" aria-disabled={shut || undefined} onClick={() => answer("yes")} style={{ minWidth: 110, position: "relative", overflow: "hidden", opacity: shut ? 0.55 : 1 }}>{good ? "Publish site" : "OK"}</Button></div>
            </div>
          ) : (
            <div className="d-keep"><span>Photo {Math.min(n + 1, 12)} of 12</span><span className="cw-grow" /><Button kind="quiet" onClick={keep}>Skip</Button><Button kind="primary" style={{ minWidth: 110 }} onClick={keep}>Keep</Button></div>
          )}
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism();
  return (
    <>
      <Bar text="Tienes prisa: pulsa “Keep” lo más rápido que puedas hasta llegar a la foto 12.">{toggle}</Bar>
      <Pair><Side good={false} mech={mech} /><Side good mech={mech} /></Pair>
    </>
  );
}

export const permiso: Bench = {
  id: "permiso",
  group: "Tiempo y errores",
  name: "Pedir permiso",
  title: "Un permiso que no se acepta sin querer",
  why: "La pregunta llega cuando el agente quiere, y puede caer justo donde ya estabas pulsando. Ese clic iba para otra cosa y termina publicando tu página. La guarda descarta lo que llega demasiado pronto y sigue esperando mientras sigas pulsando. Y el botón dice lo que hace: “Publish site” te frena en una lectura de reojo, “OK” no.",
  number: ["500 ms", "desde que aparece, y otra vez desde cada clic descartado. Leer una pregunta toma más que eso, así que casi nadie nota la espera."],
  proof: [
    { kind: "Guía de plataforma", says: "Los navegadores lo hacen con sus propios permisos: Firefox espera 1 s en sus diálogos, y Chrome lo que dura un doble clic. El botón nombra la acción.", links: [["Chromium", "https://github.com/chromium/chromium/blob/main/ui/views/input_event_activation_protector.cc"], ["Firefox", "https://github.com/mozilla-firefox/firefox/blob/main/modules/libpref/init/all.js"], ["Apple", "https://developer.apple.com/design/human-interface-guidelines/alerts"]] },
    { kind: "Estudio", says: "La gente aprueba cerca del 93 % de los permisos de Claude Code, según el proveedor.", links: [["Anthropic", "https://www.anthropic.com/engineering/claude-code-auto-mode"]] },
  ],
  crew: ["Sí", "La tarjeta actual activa “Allow” en cuanto aparece. La guarda son pocas líneas y no molesta. Nombrar la acción vale para lo que sale de tu computador o no se deshace; en un comando cualquiera, “Allow” está bien."],
  Demo,
};
