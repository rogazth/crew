import { Check, ChevronRight, Circle, CircleAlert, FileSpreadsheet, Globe, Image, Pencil, Search, SkipForward, type LucideIcon } from "lucide-react";
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Button, Face, State, Working } from "../../scene/kit";
import { Range } from "../../ui/ui";
import { Fold, LabButton, Me, MenuAsk, Say, Stage, Talk, Well, Win, clock, type Piece } from "./shared";

interface Step { id: string; icon: LucideIcon; now: string; did: string; todo: string; for: number; of?: number }
const STEPS: Step[] = [
  { id: "read", icon: FileSpreadsheet, now: "Reading winter-menu.xlsx", did: "Read winter-menu.xlsx", todo: "Read the spreadsheet", for: 12 },
  { id: "prices", icon: Search, now: "Checking prices", did: "Checked 32 prices, fixed 2", todo: "Check the 32 prices", for: 40, of: 32 },
  { id: "photos", icon: Image, now: "Placing photos", did: "Placed 14 photos", todo: "Place the 14 photos", for: 70, of: 14 },
  { id: "phone", icon: Globe, now: "Checking the page on a phone", did: "Checked the page on a phone", todo: "Check it on a phone", for: 45 },
  { id: "write", icon: Pencil, now: "Writing the summary", did: "Wrote the summary", todo: "Write a summary", for: 15 },
];
const END = 182;
const Time = createContext({ t: 0 });
function Frame({ children }: { children: ReactNode }) {
  const [t, setT] = useState(96);
  const [play, setPlay] = useState(true);
  useEffect(() => {
    if (!play) return;
    const i = setInterval(() => setT((x) => Math.min(END + 6, x + 1)), 125);
    return () => clearInterval(i);
  }, [play]);
  useEffect(() => { if (t >= END + 6) setPlay(false); }, [t]);
  return (
    <Time.Provider value={{ t }}>
      <div className="i-control">
        <b>El reloj</b>
        <LabButton on={play} onClick={() => { if (t >= END) setT(0); setPlay(!play); }}>{play ? "Pausar" : t >= END ? "Desde el principio" : "Seguir"}</LabButton>
        <div className="i-range"><Range label="Tiempo de trabajo, 8 veces más rápido" value={Math.min(t, END)} min={0} max={END} unit=" s" onChange={(x) => { setPlay(false); setT(x); }} /></div>
      </div>
      {children}
    </Time.Provider>
  );
}
interface At { step: Step; state: "done" | "now" | "todo" | "skipped"; took: number; count?: string }
function plan(t: number, skipped: string[] = []) {
  let from = 0;
  const steps: At[] = STEPS.map((step) => {
    if (skipped.includes(step.id)) return { step, state: "skipped", took: 0 };
    const at = from;
    from += step.for;
    if (t >= from) return { step, state: "done", took: step.for };
    if (t < at) return { step, state: "todo", took: 0 };
    const count = step.of ? `${Math.max(1, Math.ceil(((t - at) / step.for) * step.of))} of ${step.of}` : undefined;
    return { step, state: "now", took: t - at, ...(count ? { count } : {}) };
  });
  return { steps, total: from, over: t >= from, now: steps.find((s) => s.state === "now") };
}
function Room({ children, over, after }: { children: ReactNode; over: boolean; after?: ReactNode }) {
  const [text, setText] = useState("");
  const [said, setSaid] = useState<string[]>([]);
  return (
    <Win>
      <Talk turn={`${over}${said.length}`} dock={<Well value={text} onChange={setText} onSend={() => { setSaid([...said, text.trim()]); setText(""); }} placeholder={over ? "Message Iris…" : "Write the next message"} busy={!over} />}>
        <MenuAsk />
        {children}
        {over && (after ?? <Say><p>The page is ready. 30 of the 32 prices already matched. The other two were out of date on the site, so I used the spreadsheet.</p></Say>)}
        {said.map((s, i) => (over ? <Me key={i}>{s}</Me> : <div key={i} className="ix-queued"><span>Queued</span><div className="cw-me">{s}</div></div>))}
      </Talk>
    </Win>
  );
}

/* ── One line ── */
function OneLine() {
  const { t } = useContext(Time);
  const [open, setOpen] = useState(false);
  const p = plan(t);
  return (
    <Stage>
      <Room over={p.over}>
        <div className="ix-work">
          <button type="button" className="ix-work-line" aria-expanded={open} onClick={() => setOpen(!open)}>
            {!p.over && <Working size={16} />}
            <span>{p.over ? `Worked for ${clock(p.total)}` : p.now!.step.now}</span>
            {p.now?.count && <small>{p.now.count}</small>}
            {!p.over && <time>{clock(t)}</time>}
            <ChevronRight className="ix-chev" />
          </button>
          <Fold open={open}><ul className="ix-did">{p.steps.filter((s) => s.state === "done").map((s) => <li key={s.step.id}><s.step.icon /><span>{s.step.did}</span><time>{clock(s.took)}</time></li>)}{!p.steps.some((s) => s.state === "done") && <li><span>Just started</span></li>}</ul></Fold>
        </div>
      </Room>
    </Stage>
  );
}

/* ── Checklist ── */
function Checklist() {
  const { t } = useContext(Time);
  const [skip, setSkip] = useState<string[]>([]);
  const p = plan(t, skip);
  useEffect(() => { if (t < 2) setSkip([]); }, [t]);
  const done = p.steps.filter((s) => s.state === "done").length;
  const count = p.steps.filter((s) => s.state !== "skipped").length;
  return (
    <Stage strip={<span>Pasa el puntero por un paso que falta: se puede saltar.</span>}>
      <Room over={p.over}>
        <section className="ix-plan" aria-label="Plan">
          <header><b>{p.over ? "Done" : `Step ${Math.min(done + 1, count)} of ${count}`}</b><time>{clock(Math.min(t, p.total))}</time></header>
          <ol>
            {p.steps.map(({ step, state, took, count: c }) => (
              <li key={step.id} data-state={state}>
                <span className="ix-tick">{state === "done" ? <Check /> : state === "now" ? <Working size={15} /> : state === "skipped" ? <SkipForward /> : <Circle />}</span>
                <span>{state === "done" ? step.did : state === "now" ? step.now : step.todo}</span>
                {state === "now" ? <small>{c}</small> : state === "done" ? <time>{clock(took)}</time> : <button type="button" onClick={() => setSkip(state === "todo" ? [...skip, step.id] : skip.filter((x) => x !== step.id))}>{state === "todo" ? "Skip" : "Put back"}</button>}
              </li>
            ))}
          </ol>
        </section>
      </Room>
    </Stage>
  );
}

/* ── When you come back ── */
const LOG = ["Opened winter-menu.xlsx", "Compared the drinks, all 11 match", "Compared the pastries, 2 differ", "Changed Cardamom bun to 4.20", "Changed Mulled apple to 5.00", "Sorted the 14 photos by dish", "Placed 13 photos", "Could not find one for Rye and butter", "Used the bread photo from 2025 instead", "Opened the page on a phone", "Made the photos lighter for slow networks", "Asked Otto for the supplier costs"];
function ComeBack() {
  const [phase, setPhase] = useState<"here" | "away" | "back">("back");
  const [all, setAll] = useState(false);
  const [review, setReview] = useState(false);
  const [text, setText] = useState("");
  const [said, setSaid] = useState<string[]>([]);
  useEffect(() => {
    if (phase !== "away") return;
    const t = setTimeout(() => setPhase("back"), 1600);
    return () => clearTimeout(t);
  }, [phase]);
  const go = () => { setAll(false); setReview(false); setSaid([]); setPhase("away"); };
  return (
    <Stage strip={<><LabButton disabled={phase === "away"} onClick={go}>Irme 42 minutos y volver</LabButton><LabButton disabled={phase === "here"} onClick={() => { setSaid([]); setPhase("here"); }}>Si me hubiera quedado</LabButton></>}>
      <div className="i-away" data-on={phase === "away" || undefined}><span>Estás en otra cosa</span></div>
      <Win>
        <Talk turn={`${phase}${said.length}${review}`} dock={<Well value={text} onChange={setText} onSend={() => { setSaid([...said, text.trim()]); setText(""); }} placeholder="Message Iris…" busy={phase === "here"} />}>
          <MenuAsk />
          {phase === "here" ? <><ul className="ix-did" data-free>{LOG.slice(0, 7).map((l) => <li key={l}><span>{l}</span></li>)}</ul><div className="cw-now"><Working size={16} /><span>Placing photos</span></div></> : phase === "back" && (
            <>
              <div className="ix-cut-line"><span>You left at 10:04</span></div>
              <section className="ix-back" aria-label="While you were away">
                <header><b>While you were away</b><time>42m</time></header>
                <ul>
                  <li><Check /><span>Fixed 2 of the 32 prices</span></li>
                  <li><Check /><span>Placed the 14 photos</span></li>
                  <li data-warn><CircleAlert /><span>No photo for Rye and butter, so I used last year's</span></li>
                </ul>
                <button type="button" className="ix-see" aria-expanded={all} onClick={() => setAll(!all)}><span>All 12 steps</span><ChevronRight className="ix-chev" /></button>
                <Fold open={all}><ul className="ix-did" data-free>{LOG.map((l) => <li key={l}><span>{l}</span></li>)}</ul></Fold>
                <footer><span className="ix-lead"><Face bot="Iris" size={22} /></span><span className="ix-fill">{review ? "You are reviewing the page" : "Ready to publish. Waiting for you"}</span><Button small kind="primary" disabled={review} onClick={() => setReview(true)}>Review</Button></footer>
              </section>
            </>
          )}
          {said.map((s, i) => <Me key={i}>{s}</Me>)}
        </Talk>
      </Win>
    </Stage>
  );
}

/* ── Everyone at once ── */
interface Bit { from: number; to: number; say: string; wait?: string }
interface Who { bot: string; job: string; bits: Bit[]; ask?: { from: number; say: string; yes: string } }
const SPAN = 24;
const TEAM: Who[] = [
  { bot: "Iris", job: "Winter menu page", bits: [{ from: 0, to: 7, say: "Placing 14 photos" }, { from: 7, to: 16, say: "supplier costs", wait: "Otto" }, { from: 16, to: 24, say: "Updating the margins" }] },
  { bot: "Otto", job: "Reply to suppliers", bits: [{ from: 0, to: 9, say: "Reading 4 supplier emails" }, { from: 9, to: 16, say: "Adding the costs to the spreadsheet" }] },
  { bot: "Nora", job: "December invoices", bits: [{ from: 2, to: 11, say: "Matching 41 payments" }, { from: 11, to: 16, say: "the Nordmilk invoice", wait: "Otto" }, { from: 16, to: 21, say: "Closing December" }] },
  { bot: "Milo", job: "Bookings", bits: [{ from: 0, to: 5, say: "Answering 6 emails" }], ask: { from: 5, say: "A table for 12 on the 31st?", yes: "Answer" } },
];
const hour = (m: number) => `10:${String(Math.floor(m)).padStart(2, "0")}`;
function Team() {
  const { t } = useContext(Time);
  const [lit, setLit] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState<number | null>(null);
  const m = Math.min(SPAN, (t / END) * SPAN);
  useEffect(() => { if (said !== null && m < said) setSaid(null); }, [m, said]);
  const pos = (a: number, b: number) => ({ "--a": `${(a / SPAN) * 100}%`, "--w": `${((b - a) / SPAN) * 100}%` }) as CSSProperties;
  return (
    <Stage strip={<span>Mueve el reloj. Pasa el puntero por alguien que espera: se marca a quién.</span>}>
      <Win title="Today" mark={null}>
        <div className="cw-log ix-team">
          <div className="ix-team-in">
            <header><h2>Today</h2><div className="ix-hours" aria-hidden>{[0, 6, 12, 18].map((h) => <time key={h} style={pos(h, h)}>{hour(h)}</time>)}</div></header>
            <ul>
              {TEAM.map((w) => {
                const bits = w.ask && said !== null ? [...w.bits, { from: w.ask.from, to: said, say: "Waiting for you", wait: "you" }, { from: said, to: SPAN, say: "Booking the big table" }] : w.ask ? [...w.bits, { from: w.ask.from, to: SPAN, say: w.ask.say, wait: "you" }] : w.bits;
                const past = bits.filter((b) => b.from <= m);
                const now = past.find((b) => m < b.to) ?? (m >= SPAN && past.at(-1)?.to === SPAN ? past.at(-1) : undefined);
                const last = past.at(-1);
                const state = !past.length ? "todo" : !now ? "done" : now.wait === "you" ? "needs" : now.wait ? "waits" : "works";
                const words = state === "todo" ? "Starts soon" : state === "done" ? `Done at ${hour(last!.to)}` : state === "waits" ? <>Waiting for <b>{now!.wait}</b>: {now!.say}</> : now!.say;
                return (
                  <li key={w.bot} data-state={state} data-lit={lit === w.bot || undefined}>
                    <div className="ix-mate" onPointerEnter={() => setLit(now?.wait && now.wait !== "you" ? now.wait : null)} onPointerLeave={() => setLit(null)}>
                      <button type="button" className="ix-mate-open" aria-expanded={open === w.bot} aria-label={`${w.bot}, ${w.job}`} onClick={() => setOpen(open === w.bot ? null : w.bot)}>
                        <span className="ix-lead"><Face bot={w.bot} size={30} busy={state === "works"} /></span>
                        <span className="ix-fill"><b>{w.bot}</b><small>{w.job}</small></span>
                      </button>
                      <p>{state === "works" && <Working size={14} />}{state === "done" && <Check />}{state === "needs" && <State of="needs" />}{state === "waits" && <Face bot={now!.wait!} size={16} />}<span>{words}</span></p>
                      {state === "needs" && <Button small kind="primary" onClick={() => setSaid(Math.max(m, w.ask!.from + 0.5))}>{w.ask!.yes}</Button>}
                      <div className="ix-track" aria-hidden>
                        {past.map((b) => <i key={b.from} data-wait={b.wait ? (b.wait === "you" ? "you" : "other") : undefined} style={pos(b.from, Math.min(b.to, m))} />)}
                        <i className="ix-nowline" style={pos(m, m)} />
                      </div>
                    </div>
                    <Fold open={open === w.bot}><ul className="ix-did">{past.map((b) => <li key={b.from}><time>{hour(b.from)}</time><span>{b.wait ? (b.wait === "you" ? "Waited for you" : `Waited for ${b.wait}: ${b.say}`) : b.say}</span></li>)}{!past.length && <li><span>Nothing yet</span></li>}</ul></Fold>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </Win>
    </Stage>
  );
}

export const longwork: Piece = {
  id: "trabajo",
  name: "Trabajo largo",
  question: "Cómo sabes que un agente sigue vivo, cuánto le falta y qué hizo cuando no mirabas.",
  pick: ["lista"],
  why: [
    "Elegiría la lista que se completa sola, para cualquier trabajo que pase de medio minuto. Responde las tres preguntas de quien espera: qué hace, cuánto falta y si va por donde yo quería. Y deja corregir antes de que llegue al paso equivocado.",
    "Para lo corto basta la línea. Según Anthropic, la mitad de los turnos de Claude Code dura menos de 45 segundos, y un plan de cinco pasos para eso es ruido.",
    "El resumen al volver se suma a cualquiera de las dos: aparece solo si te fuiste. La vista de todos pide una página propia, y solo cuando haya tres o más trabajando.",
  ],
  cell: 520,
  height: 560,
  Frame,
  alts: [
    { id: "linea", name: "Una línea", bet: "Apuesta a que alcanza con saber que sigue vivo y qué está haciendo ahora.", wins: "El trabajo dura menos de un minuto.", loses: "Dura diez: no dice cuánto falta ni si va bien encaminado.", from: [{ label: "Cursor escribe cada paso como una línea gris", shot: "calm/cursor.png" }, { label: "Apple: decir la acción concreta, no Processing", url: "https://developer.apple.com/design/human-interface-guidelines/generative-ai" }], View: OneLine },
    { id: "lista", name: "Lista que se completa", bet: "Apuesta a que ver el plan entero calma, porque se entiende cuánto falta y se puede corregir a tiempo.", wins: "Pasos claros y más de medio minuto de trabajo.", loses: "El agente cambia de plan a mitad de camino y la lista miente o se reescribe.", from: [{ label: "NN/g: pasados 10 segundos, mostrar pasos hechos y pasos por hacer", url: "https://www.nngroup.com/articles/designing-for-waits-and-interruptions/" }], View: Checklist },
    { id: "volver", name: "Resumen al volver", bet: "Apuesta a que casi nadie mira trabajar a un agente: lo que importa es lo que encuentras al volver.", wins: "Lo dejas trabajando y regresas a la media hora.", loses: "Te quedaste mirando: ya lo sabes todo y el resumen sobra.", from: [{ label: "NN/g: al volver, decir qué pasó y cuánto tardó", url: "https://www.nngroup.com/articles/designing-for-waits-and-interruptions/" }], View: ComeBack },
    { id: "todos", name: "Todos a la vez", bet: "Apuesta a que un día de trabajo se entiende como una agenda: una fila por persona y el tiempo hacia la derecha.", wins: "Tres o más agentes dependen unos de otros.", loses: "Con uno o dos es una página para decir lo que ya dice la sidebar.", from: [{ label: "La vista de flota de Warp, con nombres en vez de cuadritos", shot: "futuristic/warp.png" }, { label: "La metáfora es un calendario, que cualquiera sabe leer" }], View: Team },
  ],
};
