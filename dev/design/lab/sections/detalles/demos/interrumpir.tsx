import { FastForward, Globe, PanelRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ProviderMark } from "../../../scene/data";
import { IconButton } from "../../../scene/kit";
import { Seg } from "../../../ui/ui";
import { Bar, Flip, Half, Pair, Piece, useLoop, useMechanism, useMotion, useTimers, type Bench } from "../bench";
import sweets from "../../../../art/sweets.jpg";

const WIDE = 190;
const TIME = 500;
type Way = "keyframes" | "transition" | "spring";
interface Shot { t: number; x: number; cut: boolean }

function Side({ way, open, beat, mech, slow, move, flip }: { way: Way; open: boolean; beat: number; mech: boolean; slow: boolean; move: boolean; flip: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [run] = useLoop();
  const [spring] = useLoop();
  const body = useRef({ x: 0, v: 0, at: 0 });
  const film = useRef({ t0: 0, last: 0, shots: [] as Shot[] });
  const time = move ? TIME * (slow ? 4 : 1) : 0;

  // The spring keeps where it is and how fast it goes; a new order only changes where it is going.
  useEffect(() => {
    if (way !== "spring") return void panel.current!.style.removeProperty("transform");
    const b = body.current, goal = open ? 1 : 0;
    if (!move) { b.x = goal; b.v = 0; panel.current!.style.transform = `translateX(${(1 - goal) * WIDE}px)`; return; }
    let prev = 0;
    spring((ms) => {
      let left = Math.min(50, ms - prev) / (slow ? 4000 : 1000);
      prev = ms;
      while (left > 0) { const dt = Math.min(0.002, left); b.v += (-170 * (b.x - goal) - 26 * b.v) * dt; b.x += b.v * dt; left -= dt; }
      const rest = Math.abs(b.x - goal) < 0.001 && Math.abs(b.v) < 0.01;
      if (rest) { b.x = goal; b.v = 0; }
      panel.current!.style.transform = `translateX(${(1 - b.x) * WIDE}px)`;
      return !rest;
    });
  }, [open, way, slow, move, spring]);

  useEffect(() => { film.current.last = 0; }, [slow]);
  // The camera: where the panel is in every frame, and the frames in which it moved further than it could.
  useEffect(() => {
    if (!beat) return;
    const f = film.current, now = performance.now();
    if (!f.last || now - f.last > 1400 * (slow ? 3 : 1)) { f.t0 = now; f.shots = []; }
    f.last = now;
    run((ms) => {
      const t = performance.now() - f.t0;
      const x = 1 - new DOMMatrix(getComputedStyle(panel.current!).transform).m41 / WIDE;
      const before = f.shots.at(-1);
      const could = before ? 0.05 + ((t - before.t) / 1000) * (slow ? 1.6 : 6) : 9;
      f.shots.push({ t, x, cut: !!before && Math.abs(x - before.x) > could });
      setShots([...f.shots]);
      return ms < (slow ? 2300 : 900);
    });
  }, [beat, run, slow]);

  const cuts = shots.filter((s) => s.cut);
  const worst = Math.max(0, ...shots.map((s, i) => (s.cut ? Math.abs(s.x - shots[i - 1]!.x) * WIDE : 0)));
  const span = Math.max(slow ? 6000 : 1800, shots.at(-1)?.t ?? 0);
  const at = (s: Shot) => `${(s.t / span) * 500},${66 - s.x * 58}`;
  return (
    <Half label={way === "keyframes" ? "Con keyframes" : way === "transition" ? "Con transition" : "Con spring"} good={way !== "keyframes"} bad={move && cuts.length > 0} height={230}
      out={!move ? "Sin movimiento: cambia de una vez" : cuts.length ? `Saltó ${cuts.length === 1 ? "1 vez" : `${cuts.length} veces`}, hasta ${Math.round(worst)} px de golpe` : "Sin saltos"}
      foot={mech && (
        <figure className="d-film">
          <svg viewBox="0 0 500 72" preserveAspectRatio="none" role="img" aria-label="Posición del panel en el tiempo">
            <path className="d-axis" d="M0 8H500M0 66H500" />
            <polyline points={shots.map(at).join(" ")} />
            {shots.map((s, i) => s.cut && move && <path key={i} className="d-jump" d={`M${at(shots[i - 1]!)}L${at(s)}`} />)}
          </svg>
          <figcaption><span>abierto</span><span>cerrado</span></figcaption>
        </figure>
      )}>
      <Piece>
        <div className="d-shell">
          <div className="cw-tabs"><span className="cw-tab" data-on><ProviderMark of="claude" /><b>Winter menu page</b></span><span className="cw-grow" /><IconButton icon={PanelRight} label={open ? "Hide panel" : "Show panel"} tip={false} onClick={flip} /></div>
          <div className="d-lines" style={{ maxWidth: 260 }}><p>The new prices are on the page.</p><p>I left the photo of the buns on top, it is the one people click.</p></div>
          <div ref={panel} className="d-drawer" data-way={way} data-open={open} data-used={beat > 0 || undefined} style={{ "--t": `${time}ms`, width: WIDE } as React.CSSProperties} inert={!open}>
            <div className="cw-address"><Globe /><span>cafenorte.com</span></div><img src={sweets} alt="" />
          </div>
        </div>
      </Piece>
    </Half>
  );
}

function Demo() {
  const [mech, toggle] = useMechanism(true);
  const [move, gate] = useMotion();
  const [open, setOpen] = useState(false);
  const [beat, setBeat] = useState(0);
  const [way, setWay] = useState<Way>("transition");
  const [slow, setSlow] = useState(false);
  const [later, forget] = useTimers();
  const flip = useCallback(() => { setOpen((o) => !o); setBeat((n) => n + 1); }, []);
  const five = () => { forget(); for (let i = 0; i < 5; i++) later(i * (slow ? 800 : 200), flip); };
  const each = { open, beat, mech, slow, move, flip };
  return (
    <>
      <Bar text="Pulsa “Abrir y cerrar” muchas veces seguidas, sin esperar a que termine.">
        {gate}
        <button type="button" className="l-btn" data-main onClick={flip}>Abrir y cerrar</button>
        <button type="button" className="l-btn" onClick={five}><FastForward />Cinco en un segundo</button>
        <Flip on={slow} set={setSlow}>Cámara lenta</Flip>
        <Seg label="El de la derecha" value={way} options={[{ id: "transition", label: "Transition" }, { id: "spring", label: "Spring" }]} onChange={setWay} />
        {toggle}
      </Bar>
      <Pair><Side way="keyframes" {...each} /><Side key={way} way={way} {...each} /></Pair>
    </>
  );
}

export const interrumpir: Bench = {
  id: "interrumpir",
  group: "Movimiento",
  name: "Interrumpir",
  title: "Un movimiento que obedece aunque no haya terminado",
  why: "Un keyframe siempre empieza en su primer cuadro. Si cierras el panel cuando iba a la mitad, salta a “abierto del todo” y desde ahí se cierra: parece un error y sientes que la app no te escuchó. Una transition parte de donde está. Un spring conserva además la velocidad, así que el cambio de sentido no tiene quiebre en la curva.",
  number: ["5 en 1 s", "Abre y cierra cinco veces en un segundo. Si algo salta, se reinicia o te hace esperar, todavía no está bien."],
  proof: [
    { kind: "Guía de plataforma", says: "Que la persona pueda cancelar el movimiento, sin esperarlo.", links: [["Apple", "https://developer.apple.com/design/human-interface-guidelines/motion"]] },
    { kind: "Oficio", says: "La prueba de los cinco toques.", links: [["Emil Kowalski", "https://aiforui.dev/skills/interrupt-ui"], ["Great animations", "https://emilkowal.ski/ui/great-animations"]] },
  ],
  crew: ["Sí", "Panel, barra lateral, menús y diálogos. Hoy los diálogos entran y salen con keyframes. Con transition alcanza; el spring solo se gana su código en algo que se arrastra y se suelta."],
  Demo,
};
