import { Bot, FileSpreadsheet, Folder, Globe, Mail, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Face, State, Working, cx, type Status } from "../../scene/kit";
import { EASE, LabButton, Me, Say, Stage, Well, Win, ghost, still, useRoom, type Piece } from "./shared";

interface Opened { said?: string; news?: News }
interface Ctx { open: (o: Opened) => void; write: (t: string) => void }

/** One field for both screens: the same element goes from one place to the other, so the eye never loses it. */
function First({ head, under, low, strip, filled, hint = "Ask anything…" }: { filled?: boolean; hint?: string; head?: (c: Ctx) => ReactNode; under?: (c: Ctx) => ReactNode; low?: boolean; strip?: ReactNode }) {
  const [chat, setChat] = useState<Opened | null>(null);
  const [text, setText] = useState("");
  const [stopped, setStopped] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const was = useRef<DOMRect>(undefined);
  const to = (next: Opened | null) => {
    was.current = dock.current?.querySelector(".cw-composer")?.getBoundingClientRect();
    if (next) { ghost(top.current); ghost(foot.current); }
    setStopped(false);
    setChat(next);
    setText("");
  };
  useLayoutEffect(() => {
    const el = dock.current?.querySelector(".cw-composer");
    if (!el || !was.current || still()) return;
    const now = el.getBoundingClientRect();
    const dy = was.current.top - now.top;
    was.current = undefined;
    if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 280, easing: EASE });
  }, [chat]);
  useRoom(top, dock);
  const ctx: Ctx = { open: to, write: (t) => { setText(t); field.current?.focus(); requestAnimationFrame(() => field.current?.setSelectionRange(t.length, t.length)); } };
  const title = chat ? chat.news?.title ?? chat.said!.slice(0, 34) : "New session";
  return (
    <Stage strip={<><LabButton disabled={!chat} onClick={() => to(null)}>Volver al inicio</LabButton>{!chat && <LabButton onClick={() => to({ said: text.trim() || "Send the winter menu to the printer" })}>Enviar un mensaje</LabButton>}{strip}</>}>
      <Win filled={(!chat && (filled || low)) || undefined} view={chat ? "chat" : "start"} mark={null} title={title}>
        <div className={cx(chat || low ? "cw-chat" : "cw-start", "ix-first")} data-low={(!chat && low) || undefined}>
          <div key="top" ref={top} className={chat ? "cw-log" : low ? "cw-start" : "ix-first-top"}>{chat ? <div className="cw-column ix-born"><Thread of={chat} stopped={stopped} /></div> : <>{head?.(ctx)}{low && under?.(ctx)}</>}</div>
          <div key="dock" ref={dock} className={chat || low ? "cw-dock" : "ix-center"}>
            <Well field={field} value={text} onChange={setText} onSend={() => to({ said: text.trim() })} placeholder={chat ? "Message…" : hint} busy={!!chat && !chat.news && !stopped} onStop={() => setStopped(true)} />
          </div>
          {!chat && under && !low && <div key="under" ref={foot} className="ix-first-under">{under(ctx)}</div>}
        </div>
      </Win>
    </Stage>
  );
}
function Thread({ of, stopped }: { of: Opened; stopped: boolean }) {
  if (of.news) return <><Me>{of.news.asked}</Me><Say><p>{of.news.said}</p></Say>{of.news.act && <div><Button kind="primary">{of.news.act}</Button></div>}</>;
  return <><Me>{of.said}</Me><div className="cw-now">{!stopped && <Working size={16} />}<span>{stopped ? "Stopped" : "Reading winter-menu.xlsx"}</span></div></>;
}

const Title = () => <h1>What are we working on?</h1>;
const Ways = () => (
  <div className="cw-ways">
    <button type="button" className="cw-way"><Bot /><span>Make a bot</span></button>
    <button type="button" className="cw-way"><Globe /><span>Open a browser tab</span></button>
    <button type="button" className="cw-way"><Folder /><span>Add a folder</span></button>
  </div>
);

/* ── While you were away ── */
interface News { id: string; bot?: string; status: Status; title: string; action: string; asked: string; said: string; act?: string }
const NEWS: News[] = [
  { id: "menu", bot: "Iris", status: "needs", title: "Publish the winter menu", action: "Review", asked: "Get the winter menu ready to publish.", said: "The page is ready: 14 photos and 32 prices, all matching the spreadsheet. Shall I publish it?", act: "Publish" },
  { id: "booking", bot: "Milo", status: "failed", title: "Booking form: the login expired", action: "Sign in", asked: "Find out why the booking form fails.", said: "I stopped halfway. The booking site signed me out and only you have the password.", act: "Sign in" },
  { id: "invoices", bot: "Nora", status: "unread", title: "December invoices are done", action: "Open", asked: "Match the December invoices with the bank.", said: "All 41 payments match. Two suppliers still have to send theirs: Nordmilk and Hansen." },
  { id: "window", bot: "Iris", status: "idle", title: "Photos for the window", action: "Resume", asked: "Pick three photos for the window.", said: "These are my three favourites. You were choosing between the second and the third." },
];
function Away({ rows, open }: { rows: News[]; open: Ctx["open"] }) {
  return (
    <section className="ix-sheet ix-news" aria-label="While you were away">
      <header><b>While you were away</b><time>3h</time></header>
      {rows.map((n) => (
        <button key={n.id} type="button" onClick={() => open({ news: n })}>
          <Face bot={n.bot ?? "Iris"} size={24} /><span>{n.title}</span><State of={n.status} /><em>{n.action}</em>
        </button>
      ))}
    </section>
  );
}
function WhileAway() {
  const [n, setN] = useState(true);
  return <First key={String(n)} filled={n} strip={<LabButton on={!n} onClick={() => setN(!n)}>Sin novedades</LabButton>} head={({ open }) => (n ? <Away rows={NEWS} open={open} /> : <Title />)} under={n ? undefined : () => <Ways />} />;
}

/* ── From context ── */
const IDEAS = [
  { id: "eve", icon: Mail, text: "Answer the 3 bookings for New Year's Eve", from: "bookings@cafenorte.com" },
  { id: "hours", icon: Globe, text: "Fix the holiday hours, the site still says open on the 24th", from: "cafenorte.com" },
  { id: "costs", icon: FileSpreadsheet, text: "Update the margins with the costs Otto added", from: "winter-menu.xlsx" },
  { id: "hansen", icon: Mail, text: "Ask Hansen for the December invoice", from: "December invoices" },
];
function Context() {
  const [gone, setGone] = useState<string[]>([]);
  const left = IDEAS.filter((i) => !gone.includes(i.id)).slice(0, 3);
  return (
    <First strip={gone.length > 0 && <LabButton onClick={() => setGone([])}>Traer las quitadas</LabButton>} filled hint="What are we working on?" under={({ write }) => (
      <div className="ix-sheet ix-ideas">
        {left.map((i) => (
          <div key={i.id}>
            <button type="button" onClick={() => write(i.text)}><i.icon /><span>{i.text}</span><small>{i.from}</small></button>
            <button type="button" className="ix-x" aria-label={`Not this: ${i.text}`} onClick={() => setGone([...gone, i.id])}><X /></button>
          </div>
        ))}
        {!left.length && <p>Nothing else for now</p>}
      </div>
    )} />
  );
}

export const first: Piece = {
  id: "inicio",
  name: "Primera pantalla",
  question: "Qué te recibe al abrir Crew, y cómo se pasa de ahí al chat. En las cuatro, escribe algo y envíalo.",
  pick: ["ausente"],
  why: [
    "Elegiría la que cuenta qué pasó mientras no estabas. Los agentes trabajan aunque cierres la ventana, así que casi siempre hay algo que ver al volver, y una pantalla vacía lo esconde.",
    "Solo aparece si hay novedades. Si no hay, queda la primera, limpia. Un tablero vacío sería peor que nada.",
    "De la última tomaría la lección: el campo es el mismo objeto en las dos pantallas y viaja en 280 ms, en vez de desaparecer de un lado y aparecer en otro.",
  ],
  cell: 520,
  height: 620,
  alts: [
    { id: "campo", name: "Solo el campo", bet: "Apuesta a que ya sabes qué pedir y que cualquier otra cosa estorba.", wins: "Entras con una idea en la cabeza.", loses: "Es tu primer día, o algo terminó y nadie te lo dice.", from: [{ label: "Es la pantalla actual de Crew, y la de casi todos los chats" }], View: () => <First head={() => <Title />} under={() => <Ways />} /> },
    { id: "ausente", name: "Mientras no estabas", bet: "Apuesta a que al volver primero quieres ponerte al día y recién después pedir algo nuevo.", wins: "Dejas agentes trabajando y vuelves horas después.", loses: "Vuelves cada cinco minutos: la lista repite lo que ya viste en la sidebar.", from: [{ label: "NN/g: pasados 10 segundos la gente se va; al volver hay que resumirle qué pasó", url: "https://www.nngroup.com/articles/designing-for-waits-and-interruptions/" }], View: WhileAway },
    { id: "contexto", name: "Ideas del contexto", bet: "Apuesta a que Crew ya sabe qué falta: lo saca de tu correo, tus archivos y lo que hicieron los bots.", wins: "No se te ocurre qué pedir, o no sabes qué es capaz de hacer.", loses: "Una sugerencia tonta al día basta para dejar de leerlas todas.", from: [{ label: "Dia propone el siguiente paso con lo que ya leyó", shot: "calm/dia-product.png" }], View: Context },
    { id: "abajo", name: "El campo siempre abajo", bet: "Apuesta a que la mano aprende un solo lugar: escribes en el mismo punto en el inicio y en el chat.", wins: "Abres muchas sesiones al día.", loses: "La pantalla vacía se ve desierta y el campo pierde protagonismo.", from: [{ label: "Apple desaconseja animar lo que se hace muy seguido; aquí no hay nada que animar", url: "https://developer.apple.com/design/human-interface-guidelines/motion" }], View: () => <First low head={() => <Title />} under={() => <Ways />} /> },
  ],
};
