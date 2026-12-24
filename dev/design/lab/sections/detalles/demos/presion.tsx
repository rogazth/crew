import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { Face } from "../../../scene/kit";
import { Bar, Half, Pair, Piece, useMechanism, useMotion, useTimers, type Bench } from "../bench";

interface Press { answer: number | null; up: number | null; done: boolean }
const SPAN = 400;

function Side({ good, mech, move }: { good: boolean; mech: boolean; move: boolean }) {
  const [down, setDown] = useState(false);
  const [sent, setSent] = useState(false);
  const [press, setPress] = useState<Press | null>(null);
  const t0 = useRef(0);
  const [later, forget] = useTimers();

  const start = () => {
    if (down) return;
    forget();
    setSent(false);
    setDown(true);
    t0.current = performance.now();
    setPress({ answer: null, up: null, done: false });
    // The frame after next is the first one the eye can see.
    if (good) requestAnimationFrame(() => requestAnimationFrame(() => setPress((p) => p && p.answer === null ? { ...p, answer: performance.now() - t0.current } : p)));
  };
  const end = () => { if (!down) return; setDown(false); const up = performance.now() - t0.current; setPress((p) => p && { ...p, up }); };
  const act = () => {
    const now = performance.now() - t0.current;
    setPress((p) => p && { answer: p.answer ?? now, up: p.up ?? now, done: true });
    setSent(true);
    forget();
    later(1100, () => setSent(false));
  };

  const span = Math.max(SPAN, (press?.up ?? 0) * 1.1);
  const x = (ms: number) => `${(ms / span) * 100}%`;
  return (
    <Half label={good ? "Responde al bajar" : "Responde al soltar"} good={good} bad={!good && !!press?.done} height={170}
      out={!press ? "Sin pulsar todavía" : press.answer === null ? "Lo tienes pulsado y no ha pasado nada" : press.up === null ? `Respondió a los ${Math.round(press.answer)} ms. Suelta para aceptar` : press.done ? `Primera respuesta a los ${Math.round(press.answer)} ms` : "Soltaste fuera: no se envió nada"}
      foot={mech && (
        <div className="d-time" aria-hidden>
          {press && press.up !== null && <>
            <i data-kind="deaf" style={{ width: x(press.answer ?? press.up) }} />
            {press.answer !== null && <i data-kind="alive" style={{ left: x(press.answer), width: `calc(${x(press.up)} - ${x(press.answer)})` }} />}
            <span style={{ left: 0 }}>baja</span><span style={{ left: x(press.up) }}>suelta, {Math.round(press.up)} ms</span>
          </>}
        </div>
      )}>
      <Piece>
        <div className="d-press">
          <div className="cw-ask">
            <div className="cw-ask-head"><Face bot="Iris" size={22} /><b>Iris wants to publish cafenorte.com</b></div>
            <div className="cw-ask-foot"><span className="cw-grow" />
              <button type="button" className="k-btn" data-kind="primary" style={{ minWidth: 104, touchAction: "manipulation", scale: good && down && move ? "0.97" : "1", opacity: good && down ? 0.82 : 1, transition: `scale ${down ? 60 : 150}ms cubic-bezier(.22,1,.36,1), opacity ${down ? 0 : 150}ms` }}
                onPointerDown={start} onPointerUp={end} onPointerCancel={end} onPointerLeave={end}
                onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") start(); }} onKeyUp={end} onClick={act}>
                {sent && <Check />}<span>{sent ? "Allowed" : "Allow"}</span>
              </button>
            </div>
          </div>
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism(true);
  const [move, gate] = useMotion();
  return (
    <>
      <Bar text="Pulsa “Allow” en los dos. Luego mantenlo apretado un segundo, y arrastra fuera antes de soltar.">{gate}{toggle}</Bar>
      <Pair><Side good={false} mech={mech} move={move} /><Side good mech={mech} move={move} /></Pair>
    </>
  );
}

export const presion: Bench = {
  id: "presion",
  group: "Movimiento",
  name: "Al pulsar",
  title: "El botón responde cuando lo tocas",
  why: "Entre bajar el dedo y soltarlo pasan unos 100 ms. Si nada cambia en ese rato, el clic se siente perdido y dan ganas de repetirlo. Encoger apenas el botón al bajar contesta “te sentí”. La acción sí espera a que sueltes, para que puedas arrepentirte y salir del botón sin enviar nada.",
  number: ["0,97", "de su tamaño, en unos 150 ms al volver. En un botón de 104 px son 3 px: se siente más de lo que se ve."],
  proof: [
    { kind: "Oficio", says: "La escala 0,97.", links: [["Emil Kowalski", "https://emilkowal.ski/ui/7-practical-animation-tips"], ["Jonas", "https://x.com/JonasAtAlter/status/2133382965015302500"]] },
    { kind: "Guía de plataforma", says: "Actuar al soltar, no al bajar.", links: [["WCAG 2.5.2", "https://www.w3.org/WAI/WCAG22/Understanding/pointer-cancellation.html"]] },
  ],
  crew: ["Solo en parte", "En botones con fondo: enviar, permitir, crear. En filas, tabs e iconos basta con cambiar el fondo al bajar, porque una lista que se encoge cada vez que eliges algo cansa. Con menos movimiento, solo baja la opacidad."],
  Demo,
};
