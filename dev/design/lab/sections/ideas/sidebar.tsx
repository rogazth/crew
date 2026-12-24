import { Archive, ChevronRight, Plus, Server, Settings, SquarePen } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ProviderMark } from "../../scene/data";
import { Face, IconButton, State, Tip, useScope, type Status } from "../../scene/kit";
import { Fold, LabButton, Later, MenuAsk, Say, Stage, Talk, Well, Win, still, useDress, useFlip, type Piece } from "./shared";
import { BOT_NAMES, ByKind, FIRST, Row, Sessions, SideShell, loudest, ofBot, useSessions, type S } from "./side";

/* ── What the four react to ── */
const BEATS: { id: string; to: Status; say: string }[] = [
  { id: "suppliers", to: "needs", say: "Otto necesita una respuesta" },
  { id: "menu", to: "working", say: "Respondiste a Iris y volvió a trabajar" },
  { id: "booking", to: "working", say: "Milo lo intenta de nuevo" },
  { id: "menu", to: "unread", say: "Iris terminó" },
  { id: "suppliers", to: "working", say: "Respondiste a Otto" },
  { id: "booking", to: "unread", say: "Milo terminó" },
  { id: "suppliers", to: "unread", say: "Otto terminó: ya nadie te espera" },
];
function Frame({ children }: { children: ReactNode }) {
  const [list, setList] = useState(FIRST);
  const [n, setN] = useState(0);
  const [wait, held] = useState(0);
  const next = () => {
    const b = BEATS[n % BEATS.length]!;
    if (n && n % BEATS.length === 0) setList(FIRST);
    setList((l) => l.map((s) => (s.id === b.id ? { ...s, status: b.to, when: "now" } : s)));
    setN(n + 1);
  };
  const ctx = useMemo(() => ({ list, held }), [list]);
  return (
    <Sessions.Provider value={ctx}>
      <div className="i-control">
        <b>Simular</b>
        <LabButton onClick={next}>Siguiente cambio</LabButton>
        <Later run={next}>Un cambio</Later>
        <LabButton onClick={() => { setList(FIRST); setN(0); }}>Reiniciar</LabButton>
        <span role="status">{wait ? `${wait === 1 ? "Un cambio espera" : `${wait} cambios esperan`} a que el puntero salga de la lista` : n ? `${BEATS[(n - 1) % BEATS.length]!.say}. El cambio pasa en las cuatro a la vez.` : "Para probar que las filas no saltan, pulsa el segundo botón y deja el puntero sobre la lista por atención."}</span>
      </div>
      {children}
    </Sessions.Provider>
  );
}

const Beside = () => {
  const [t, setT] = useState("");
  const { full } = useDress();
  return <Talk dock={<Well quiet={!full} value={t} onChange={setT} onSend={() => setT("")} placeholder="Message Iris…" />}><MenuAsk /><Say><p>The page is ready. 30 of the 32 prices already matched. The other two were out of date on the site, so I used the spreadsheet.</p></Say></Talk>;
};
const Whole = ({ side }: { side: ReactNode }) => <Stage><Win side={side} only><Beside /></Win></Stage>;

/* ── By attention ── */
type Group = "needs" | "working" | "done";
type Place = Record<Group, string[]>;
const GROUPS: [Group, string][] = [["needs", "Needs you"], ["working", "Working"], ["done", "Done"]];
const groupOf = (s: S): Group => (s.status === "needs" || s.status === "failed" ? "needs" : s.status === "working" ? "working" : "done");
/** Who stays keeps the order. Who arrives waits its turn at the end, except what just finished, which goes first. */
function settle(was: Place, list: S[]): Place {
  const next: Place = { needs: [], working: [], done: [] };
  for (const [g] of GROUPS) {
    const now = list.filter((s) => groupOf(s) === g).map((s) => s.id);
    const stay = was[g].filter((id) => now.includes(id));
    const come = now.filter((id) => !stay.includes(id));
    next[g] = g === "done" && stay.length ? [...come, ...stay] : [...stay, ...come];
  }
  return next;
}
const none: Place = { needs: [], working: [], done: [] };
function ByAttention() {
  const { list, held } = useSessions();
  const [on, setOn] = useState("menu");
  const [place, setPlace] = useState(() => settle(none, list));
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(list);
  live.current = list;
  const hold = useRef(false);
  const leave = useRef(0);
  const mark = useFlip(box, place, (e) => {
    // Only the one that changed group is lit: the rest just made room.
    if (e.dataset.flip === moved.current && !still()) e.animate([{ backgroundColor: "var(--selected)" }, { backgroundColor: "var(--selected)", offset: 0.4 }, { backgroundColor: "transparent" }], { duration: 1100, easing: "ease-out" });
  });
  const moved = useRef<string>(undefined);
  const move = () => {
    setPlace((was) => {
      const next = settle(was, live.current);
      if (JSON.stringify(next) === JSON.stringify(was)) return was;
      moved.current = live.current.find((s) => !was[groupOf(s)].includes(s.id))?.id;
      return next;
    });
    held(0);
  };
  useEffect(() => {
    if (hold.current) {
      held(list.filter((s) => !place[groupOf(s)].includes(s.id)).length);
      return;
    }
    mark();
    move();
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps
  const grab = () => { clearTimeout(leave.current); hold.current = true; };
  const free = (ms: number) => {
    clearTimeout(leave.current);
    leave.current = window.setTimeout(() => { hold.current = false; mark(); move(); }, ms);
  };
  useEffect(() => () => clearTimeout(leave.current), []);
  const by = new Map(list.map((s) => [s.id, s]));
  return (
    <SideShell>
      <div className="ix-faces" role="group" aria-label="Bots">
        {BOT_NAMES.map((b) => <Tip key={b} text={b}><button type="button" aria-label={b} onClick={() => { const s = ofBot(list, b)[0]; if (s) setOn(s.id); }}><Face bot={b} size={24} /></button></Tip>)}
        <IconButton icon={Plus} label="New bot" />
      </div>
      <div ref={box} className="cw-sessions" onPointerEnter={grab} onPointerLeave={() => free(350)}
        onFocus={(e) => e.target.matches(":focus-visible") && grab()} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(":hover") && free(0)}>
        {GROUPS.flatMap(([g, name]) => [
          <div key={g} className="cw-label ix-group" data-flip={g} data-group={g}><span>{name}</span>{place[g].length > 0 && <output>{place[g].length}</output>}</div>,
          ...place[g].map((id) => { const s = by.get(id)!; return <Row key={id} s={s} face flip on={id === on} pick={() => setOn(id)} />; }),
          place[g].length === 0 && <div key={`${g}-none`} className="ix-none" data-flip={`${g}-none`}>{g === "needs" ? "Nobody" : "Nothing"}</div>,
        ])}
      </div>
    </SideShell>
  );
}

/* ── People first ── */
function ByPerson() {
  const { list } = useSessions();
  const [on, setOn] = useState("menu");
  const [shut, setShut] = useState<Record<string, boolean>>({ Nora: true });
  const lone = ofBot(list, undefined);
  return (
    <SideShell>
      <div className="cw-label"><span>Bots</span><IconButton icon={Plus} label="New bot" /></div>
      {BOT_NAMES.map((b) => {
        const own = ofBot(list, b);
        const open = !shut[b];
        return (
          <section key={b} className="ix-person" aria-label={b}>
            <header>
              <button type="button" className="cw-row" aria-expanded={open} onClick={() => setShut({ ...shut, [b]: open })}>
                <span className="ix-lead" aria-hidden><Face bot={b} size={24} busy={loudest(own) === "working"} /></span><span>{b}</span><ChevronRight className="ix-chev" />
              </button>
              <span className="ix-person-end"><IconButton icon={Plus} label={`New session with ${b}`} /><i>{!open && <State of={loudest(own)} />}</i></span>
            </header>
            <Fold open={open}><div className="cw-sessions">{own.map((s) => <Row key={s.id} s={s} on={s.id === on} pick={() => setOn(s.id)} />)}</div></Fold>
          </section>
        );
      })}
      <div className="cw-label"><span>Without a bot</span></div>
      <div className="cw-sessions">{lone.map((s) => <Row key={s.id} s={s} on={s.id === on} pick={() => setOn(s.id)} />)}</div>
    </SideShell>
  );
}

/* ── Rail ── */
function Rail() {
  const { list } = useContext(Sessions);
  const { root } = useScope();
  const [on, setOn] = useState("menu");
  const [peek, setPeek] = useState<{ who: string; top: number } | null>(null);
  const timer = useRef(0);
  const card = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLElement | null>(null);
  const show = (who: string, el: HTMLElement, wait: number) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      from.current = el;
      const box = root.current!.getBoundingClientRect();
      const rows = who === "Other" ? ofBot(list, undefined).length : ofBot(list, who).length;
      setPeek({ who, top: Math.max(8, Math.min(el.getBoundingClientRect().top - box.top - 4, box.height - 60 - rows * 32)) });
    }, wait);
  };
  const hide = (wait = 220) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setPeek(null), wait); };
  useEffect(() => () => clearTimeout(timer.current), []);
  const own = peek ? ofBot(list, peek.who === "Other" ? undefined : peek.who) : [];
  const seat = (who: string, face: ReactNode, status: Status) => (
    <button key={who} type="button" className="ix-seat" aria-label={who} aria-expanded={peek?.who === who} data-on={ofBot(list, who === "Other" ? undefined : who).some((s) => s.id === on) || undefined}
      onPointerEnter={(e) => show(who, e.currentTarget, peek ? 0 : 300)} onPointerLeave={() => hide()} onClick={(e) => show(who, e.currentTarget, 0)}
      onFocus={(e) => e.currentTarget.matches(":focus-visible") && show(who, e.currentTarget, 0)}
      onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); show(who, e.currentTarget, 0); setTimeout(() => card.current?.querySelector<HTMLElement>(".k-item")?.focus(), 30); } if (e.key === "Escape") hide(0); }}>
      {face}<State of={status} />
    </button>
  );
  return (
    <aside className="cw-side ix-rail">
      <Tip text="Café Norte" side="right"><button type="button" className="ix-seat" aria-label="Café Norte"><span className="cw-mark">CN</span></button></Tip>
      <IconButton icon={SquarePen} label="New session" />
      <IconButton icon={Server} label="Services" />
      <hr />
      {BOT_NAMES.map((b) => seat(b, <Face bot={b} size={30} busy={loudest(ofBot(list, b)) === "working"} />, loudest(ofBot(list, b))))}
      {seat("Other", <span className="ix-other"><Archive /></span>, loudest(ofBot(list, undefined)))}
      <span className="cw-grow" />
      <IconButton icon={Settings} label="Settings" />
      {peek && root.current && createPortal(
        <div ref={card} className="ix-peek" style={{ top: peek.top }}><div className="k-menu" role="menu" aria-label={peek.who} onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={() => hide()}
          onKeyDown={(e) => {
            const items = [...e.currentTarget.querySelectorAll<HTMLElement>(".k-item")];
            const i = items.indexOf(document.activeElement as HTMLElement);
            if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
            if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
            if (e.key === "Escape" || e.key === "ArrowLeft") { from.current?.focus(); hide(0); }
          }}>
          <div className="k-group">{peek.who === "Other" ? "Without a bot" : peek.who}</div>
          {own.map((s) => <button key={s.id} type="button" role="menuitem" className="k-item" data-on={s.id === on || undefined} onClick={() => { setOn(s.id); hide(0); }}><ProviderMark of={s.provider} /><span className="ix-cut">{s.title}</span>{s.status === "idle" ? <small>{s.when}</small> : <State of={s.status} />}</button>)}
          <button type="button" role="menuitem" className="k-item"><Plus /><span>New session</span></button>
        </div></div>, root.current)}
    </aside>
  );
}

export const sidebar: Piece = {
  id: "sidebar",
  name: "Sidebar",
  question: "Qué se ve primero al mirar la izquierda: qué cosas hay, quién te necesita o con quién hablas.",
  pick: ["atencion"],
  why: [
    "Elegiría la lista por atención. Con varios agentes, la pregunta que uno se hace al mirar la izquierda es si alguien lo espera, y es la única que la responde sin leer los puntos uno por uno.",
    "Su defecto es que las filas se mueven. Se resuelve con una regla: mientras el puntero está en la lista cambia el punto, pero la fila espera a que salgas. Las caras quedan en una línea arriba porque un bot sigue siendo alguien a quien ir a buscar.",
    "La barra de caras la guardaría como la forma cerrada de esta misma sidebar.",
  ],
  cell: 285,
  height: 660,
  Frame,
  alts: [
    { id: "tipo", name: "Por tipo, como hoy", bet: "Apuesta a que recuerdas dónde está cada cosa: bots arriba, sesiones abajo, y nada cambia de lugar.", wins: "Tienes pocas sesiones, siempre las mismas.", loses: "Hay quince: para saber quién te espera hay que recorrer los puntos.", from: [{ label: "Es la estructura actual de Crew" }], View: () => <Whole side={<ByKind />} /> },
    { id: "atencion", name: "Por atención", bet: "Apuesta a que lo urgente debe estar siempre en el mismo sitio, y que sean las sesiones las que se muevan hacia él.", wins: "Varios agentes trabajan mientras haces otra cosa.", loses: "Buscas una sesión vieja de memoria: su lugar depende de su estado.", from: [{ label: "Factory agrupa en Waiting on you, Working e Idle", shot: "calm/factory-product.png" }, { label: "web.dev: lo que se mueve sin que lo pidas provoca clics equivocados", url: "https://web.dev/articles/cls" }], View: () => <Whole side={<ByAttention />} /> },
    { id: "personas", name: "Personas primero", bet: "Apuesta a que piensas en quién hace el trabajo: cada bot con sus conversaciones debajo.", wins: "Tus bots tienen oficios claros y vuelves siempre a los mismos.", loses: "Trabajas sin bots, o uno acumula veinte sesiones y empuja a los demás.", from: [{ label: "Hermes agrupa los chats bajo cada agente", shot: "calm/hermes-product.png" }], View: () => <Whole side={<ByPerson />} /> },
    { id: "rail", name: "Solo caras", bet: "Apuesta a que una cara con un punto alcanza, y a que el ancho vale más para el trabajo.", wins: "Pantalla chica, o chat y página abiertos lado a lado.", loses: "Hay más de seis bots o sesiones sin bot: sin nombres hay que adivinar.", from: [{ label: "La barra de iconos de Hermes", shot: "calm/hermes-product.png" }, { label: "NN/g recomienda esperar de 300 a 500 ms antes de abrir al pasar", url: "https://www.nngroup.com/articles/timing-exposing-content/" }], View: () => <Stage><Win side={<Rail />} className="ix-rail-win"><Beside /></Win></Stage> },
  ],
};
