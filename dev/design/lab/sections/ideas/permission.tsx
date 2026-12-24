import { Check, ChevronRight, FileSpreadsheet, Shield, Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { PRICES } from "../../scene/data";
import { Button, Face, Segmented, State, Working } from "../../scene/kit";
import { Fold, LabButton, Later, Me, MenuAsk, Say, Stage, Talk, Well, Win, type Piece } from "./shared";

/* ── Guards ── */
const ARM = 700;
const HOLD = 5;
/** False for the first moment, and while someone is typing: a click or a key meant for something else must not decide. */
function useArmed(key: unknown) {
  const [armed, setArmed] = useState(false);
  const timer = useRef(0);
  const wait = useCallback(() => { setArmed(false); clearTimeout(timer.current); timer.current = window.setTimeout(() => setArmed(true), ARM); }, []);
  useEffect(() => { wait(); return () => clearTimeout(timer.current); }, [key, wait]);
  return [armed, wait] as const;
}
type Said = "open" | "doing" | "done" | "no";
/** Yes is not final for five seconds: undoing is cheaper than asking twice. */
function useVerdict() {
  const [said, setSaid] = useState<Said>("open");
  const [left, setLeft] = useState(HOLD);
  const at = useRef(0);
  // Undo shows up where the button was: the second half of a double click must not take the answer back.
  const decide = (s: Said) => { at.current = performance.now(); setLeft(HOLD); setSaid(s); };
  useEffect(() => {
    if (said !== "doing") return;
    const t = setTimeout(() => (left > 1 ? setLeft(left - 1) : setSaid("done")), 1000);
    return () => clearTimeout(t);
  }, [said, left]);
  return { said, left, yes: () => decide("doing"), no: () => decide("no"), undo: () => performance.now() - at.current > 500 && setSaid("open"), reset: () => setSaid("open") };
}
type Verdict = ReturnType<typeof useVerdict>;
/** What was decided, in one line, with the way back while there is one. */
function Settled({ v, doing, done, no }: { v: Verdict; doing: string; done: string; no: string }) {
  return (
    <div className="ix-settled" role="status">
      {v.said === "doing" ? <Working size={14} /> : v.said === "done" ? <Check /> : <Shield />}
      <span>{v.said === "doing" ? <>{doing} in <b>{v.left}s</b></> : v.said === "done" ? done : no}</span>
      {v.said !== "done" && <Button small kind="quiet" icon={Undo2} onClick={v.undo}>Undo</Button>}
    </div>
  );
}
const Prices = () => <ul className="ix-diff">{PRICES.map((p) => <li key={p.item}><span>{p.item}</span><s>{p.was}</s><b>{p.now}</b></li>)}</ul>;

const Before = ({ long }: { long?: boolean }) => (
  <>
    <MenuAsk />
    {long && <Say><p>I started with the photos. There are 14 new ones and each has its place: the buns open the page and the nougat closes it.</p><p>Then I went through the spreadsheet line by line. The drinks were all right. In the pastries, two prices had been raised in November and nobody changed them on the site.</p></Say>}
    <Say>
      <p>The page is ready. 30 of the 32 prices already matched. These two were out of date on the site, so I used the spreadsheet:</p>
      <table><tbody>{PRICES.map((p) => <tr key={p.item}><th scope="row">{p.item}</th><td><s>{p.was}</s></td><td>{p.now}</td></tr>)}</tbody></table>
      <p>Otto is adding the new supplier costs, so the margins may move a little this afternoon.</p>
    </Say>
    <div className="cw-file"><span className="cw-file-icon"><FileSpreadsheet /></span><span><b>winter-menu.xlsx</b><small>Saved 2 minutes ago</small></span><Button small>Open</Button></div>
  </>
);
function useSaid() {
  const [text, setText] = useState("");
  const [log, setLog] = useState<string[]>([]);
  return { text, setText, log, send: () => { setLog([...log, text.trim()]); setText(""); }, clear: () => setLog([]) };
}
/** The test that separates the first two: go up to read and see whether the question is still there. */
const Up = ({ log }: { log: RefObject<HTMLDivElement | null> }) => <LabButton onClick={() => log.current?.scrollTo({ top: 0, behavior: "smooth" })}>Subir a leer</LabButton>;

/* ── In the conversation ── */
function InChat() {
  const [said, setSaid] = useState<string | null>(null);
  const s = useSaid();
  const log = useRef<HTMLDivElement>(null);
  return (
    <Stage strip={<><Up log={log} /><LabButton onClick={() => setSaid(null)}>Volver a pedir</LabButton></>}>
      <Win>
        <Talk logRef={log} turn={`${said}${s.log.length}`} dock={<Well value={s.text} onChange={s.setText} onSend={s.send} placeholder={said ? "Message Iris…" : "Answer Iris above, or write here"} />}>
          <Before long />
          {said ? <div className="cw-settled"><Shield /><span>{said}</span></div> : (
            <div className="cw-ask" role="group" aria-label="Permission">
              <div className="cw-ask-head"><Face bot="Iris" size={22} /><b>Iris wants to publish cafenorte.com</b></div>
              <dl><div><dt>Changes</dt><dd>1 page, 14 photos</dd></div><div><dt>Visible to</dt><dd>Everyone</dd></div></dl>
              <div className="cw-ask-foot"><Button kind="quiet" onClick={() => setSaid("You said no to publishing cafenorte.com")}>Deny</Button><span className="cw-grow" /><Button onClick={() => setSaid("You always allow publishing cafenorte.com")}>Always allow</Button><Button kind="primary" onClick={() => setSaid("You allowed publishing cafenorte.com")}>Allow</Button></div>
            </div>
          )}
          {s.log.map((t, i) => <Me key={i}>{t}</Me>)}
        </Talk>
      </Win>
    </Stage>
  );
}

/* ── Docked on the composer ── */
function Docked() {
  const v = useVerdict();
  const s = useSaid();
  const [here, setHere] = useState(1);
  const [see, setSee] = useState(false);
  const [armed, wait] = useArmed(here || v.said);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const again = () => { v.reset(); s.clear(); setSee(false); setHere((h) => Math.abs(h) + 1); };
  const act = (f: () => void) => () => armed && f();
  const top = here > 0 && (
    <div className="ix-request" key={here} role="group" aria-label="Permission">
      {v.said === "open" ? (
        <>
          <div className="cw-ask-head"><Face bot="Iris" size={22} /><b>Publish cafenorte.com?</b><span className="cw-grow" /><State of="needs" /></div>
          <button type="button" className="ix-see" aria-expanded={see} onClick={() => setSee(!see)}><span>1 page, 14 photos, 2 prices. Everyone will see it.</span><ChevronRight className="ix-chev" /></button>
          <Fold open={see}><Prices /></Fold>
          <div className="cw-ask-foot" data-arming={!armed || undefined}><Button kind="quiet" aria-disabled={!armed} onClick={act(() => { v.no(); field.current?.focus(); })}>Not now</Button><span className="cw-grow" /><Button kind="primary" aria-disabled={!armed} onClick={act(v.yes)}>Publish</Button></div>
        </>
      ) : <Settled v={v} doing="Publishing" done="cafenorte.com is live" no="Not published" />}
    </div>
  );
  return (
    <Stage strip={<><Up log={log} /><LabButton onClick={again}>Volver a pedir</LabButton><Later run={again}>Pedir</Later></>}>
      <Win>
        <Talk logRef={log} turn={s.log.length} dock={<Well field={field} top={top} value={s.text} onChange={(t) => { s.setText(t); if (v.said === "open") wait(); }} onSend={() => { s.send(); if (v.said !== "open" && v.said !== "doing") setHere(-Math.abs(here)); }} placeholder={v.said === "open" ? "Or tell Iris what to change first" : v.said === "no" ? "What should Iris change?" : "Message Iris…"} />}>
          <Before long />
          {s.log.map((t, i) => <Me key={i}>{t}</Me>)}
        </Talk>
      </Win>
    </Stage>
  );
}

/* ── Several at once ── */
const BATCH = [
  { bot: "Iris", ask: "Publish cafenorte.com", more: <Prices />, yes: "Publish", doing: "Publishing", done: "Live", no: "Not published" },
  { bot: "Otto", ask: "Email 4 suppliers", more: <p>Nordmilk, Hansen, Møller and Fjord Coffee. Asks each for the January price list, due on the 8th.</p>, yes: "Send", doing: "Sending", done: "Sent", no: "Not sent" },
  { bot: "Milo", ask: "Cancel 2 repeated bookings", more: <p>Lund, 28 December at 19:00, and Berg, 30 December at 20:00. Each has another booking for the same table.</p>, yes: "Cancel both", doing: "Cancelling", done: "Cancelled", no: "Kept" },
] as const;
function Item({ b, armed, settle }: { b: (typeof BATCH)[number]; armed: boolean; settle: (bot: string, closed: boolean) => void }) {
  const v = useVerdict();
  const [see, setSee] = useState(false);
  useEffect(() => settle(b.bot, v.said === "done" || v.said === "no"), [v.said]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = (f: () => void) => () => armed && (setSee(false), f());
  return (
    <li>
      <div className="ix-item" data-said={v.said} data-arming={!armed || undefined}>
        <Face bot={b.bot} size={24} />
        <button type="button" className="ix-see" aria-expanded={see} onClick={() => setSee(!see)}><span>{b.ask}</span><ChevronRight className="ix-chev" /></button>
        {v.said === "open" ? <span className="ix-pair"><Button small kind="quiet" aria-disabled={!armed} onClick={act(v.no)}>Not now</Button><Button small aria-disabled={!armed} onClick={act(v.yes)}>{b.yes}</Button></span>
          : <span className="ix-pair" role="status"><small>{v.said === "doing" ? `${b.doing} in ${v.left}s` : v.said === "done" ? b.done : b.no}</small>{v.said !== "done" ? <Button small kind="quiet" onClick={v.undo}>Undo</Button> : <Check />}</span>}
      </div>
      <Fold open={see}><div className="ix-more">{b.more}</div></Fold>
    </li>
  );
}
function Batch() {
  const s = useSaid();
  const [n, setN] = useState(1);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [gone, setGone] = useState(false);
  const [armed, wait] = useArmed(n);
  const over = useRef(false);
  const left = BATCH.filter((b) => !closed[b.bot]).length;
  // It leaves when there is nothing to decide and the pointer is elsewhere: never from under a click.
  useEffect(() => {
    if (left) return;
    const t = setInterval(() => !over.current && setGone(true), 1600);
    return () => clearInterval(t);
  }, [left]);
  const settle = useCallback((bot: string, c: boolean) => setClosed((m) => ({ ...m, [bot]: c })), []);
  const again = () => { setClosed({}); setGone(false); setN(n + 1); };
  const top = !gone && (
    <div className="ix-request" key={n} role="group" aria-label="Waiting for you" onPointerEnter={() => (over.current = true)} onPointerLeave={() => (over.current = false)}>
      <header className="ix-batch-head"><b>{left ? `${left} waiting for you` : "All answered"}</b>{left > 0 && <State of="needs" />}</header>
      <ul className="ix-batch">{BATCH.map((b) => <Item key={b.bot} b={b} armed={armed} settle={settle} />)}</ul>
    </div>
  );
  return (
    <Stage strip={<><LabButton onClick={again}>Volver a pedir</LabButton><span>Responde dos seguidas: la segunda no se mueve bajo el puntero.</span></>}>
      <Win title="December invoices">
        <Talk turn={s.log.length} dock={<Well top={top} value={s.text} onChange={(t) => { s.setText(t); wait(); }} onSend={s.send} placeholder="Message Nora…" />}>
          <Me>Match the December invoices with the bank.</Me>
          <Say><p>39 of the 41 payments match. I am looking for the other two in the bank statement.</p></Say>
          <div className="cw-now"><Working size={16} /><span>Reading statement-december.pdf</span></div>
          {s.log.map((t, i) => <Me key={i}>{t}</Me>)}
        </Talk>
      </Win>
    </Stage>
  );
}

/* ── With what will happen ── */
const PAGE = [["Cardamom bun", "4.20"], ["Mulled apple", "5.00"], ["Almond nougat", "3.40"], ["Rye and butter", "3.90"], ["Dark chocolate", "4.80"]] as const;
const MAIL = "Hello,\n\nCould you send me your January price list by the 8th? We are closing the winter menu and want to keep your products on it.\n\nThank you,\nCafé Norte";
function Preview() {
  const [what, setWhat] = useState<"page" | "mail">("page");
  const [n, setN] = useState(0);
  const pick = (w: "page" | "mail") => { setWhat(w); setN(n + 1); };
  return (
    <Stage strip={<><LabButton on={what === "page"} onClick={() => pick("page")}>Publicar la página</LabButton><LabButton on={what === "mail"} onClick={() => pick("mail")}>Enviar un correo</LabButton></>}>
      <Win title={what === "page" ? "Winter menu page" : "Reply to suppliers"} mark={what === "page" ? "claude" : "codex"}><PreviewChat key={what + n} what={what} /></Win>
    </Stage>
  );
}
function PreviewChat({ what }: { what: "page" | "mail" }) {
  const v = useVerdict();
  const s = useSaid();
  const [all, setAll] = useState(false);
  const [mail, setMail] = useState(MAIL);
  const [armed] = useArmed(v.said);
  const page = what === "page";
  const act = (f: () => void) => () => armed && f();
  let body: ReactNode;
  if (page) {
    body = (
      <div className="cw-site ix-page" data-all={all || undefined}>
        {all && <div className="cw-site-photo" />}
        <ul>{PAGE.filter(([a]) => all || PRICES.some((p) => p.item === a)).map(([a, b]) => { const p = PRICES.find((x) => x.item === a); return <li key={a} data-new={p ? "" : undefined}><span>{a}</span>{p && <s>{p.was}</s>}<span>{b}</span></li>; })}</ul>
      </div>
    );
  } else {
    body = (
      <div className="ix-mail">
        <dl><div><dt>To</dt><dd>Nordmilk, Hansen, Møller, Fjord Coffee</dd></div><div><dt>Subject</dt><dd>January price list</dd></div></dl>
        <textarea aria-label="Email text" spellCheck={false} value={mail} onChange={(e) => setMail(e.target.value)} />
      </div>
    );
  }
  return (
    <Talk turn={v.said + s.log.length} dock={<Well value={s.text} onChange={s.setText} onSend={s.send} {...(page ? {} : { model: "GPT-6 Astra" })} placeholder={page ? "Message Iris…" : "Message Otto…"} />}>
      {page ? <Say><p>The page is ready. Two prices were out of date on the site, so I used the spreadsheet.</p></Say> : <Say><p>None of the four has sent January prices yet. I wrote one email for all of them.</p></Say>}
      <div className="cw-ask" role="group" aria-label="Permission">
        <div className="cw-ask-head"><Face bot={page ? "Iris" : "Otto"} size={22} /><b>{page ? "2 prices change on cafenorte.com" : "1 email to 4 suppliers"}</b><span className="cw-grow" />{page && <Segmented label="Preview" options={["Changes", "Page"]} onChange={(i) => setAll(i === 1)} />}</div>
        {body}
        {v.said === "open" ? <div className="cw-ask-foot" data-arming={!armed || undefined}><Button kind="quiet" aria-disabled={!armed} onClick={act(v.no)}>{page ? "Don't publish" : "Don't send"}</Button><span className="cw-grow" /><Button kind="primary" aria-disabled={!armed} onClick={act(v.yes)}>{page ? "Publish" : "Send 4 emails"}</Button></div>
          : <Settled v={v} doing={page ? "Publishing" : "Sending"} done={page ? "cafenorte.com is live" : "Sent to 4 suppliers"} no={page ? "Not published" : "Not sent"} />}
      </div>
      {s.log.map((t, i) => <Me key={i}>{t}</Me>)}
    </Talk>
  );
}

export const permission: Piece = {
  id: "permiso",
  name: "Permiso",
  question: "Dónde aparece un agente cuando necesita tu sí, qué te muestra para decidir y qué pasa si haces clic sin querer.",
  pick: ["anclado"],
  why: [
    "Elegiría la anclada al composer. La pregunta siempre está en el mismo lugar, aunque hayas subido a leer justo lo que necesitas para contestarla. Cuando esperan varios agentes, ese mismo lugar crece y es la tercera.",
    "Anthropic midió que la gente aprueba el 93 % de los permisos. Con ese número, el botón no protege: protegen ver la consecuencia y poder arrepentirse. Por eso el botón dice Publish, y durante 5 segundos se puede deshacer.",
    "Para lo que sale hacia otras personas, como un correo, abriría la vista previa de la cuarta sin que haya que pedirla.",
  ],
  cell: 520,
  height: 600,
  alts: [
    { id: "chat", name: "En la conversación", bet: "Apuesta a que la pregunta pertenece al punto del chat donde nació.", wins: "Respondes en el momento y luego quieres ver en la historia qué autorizaste.", loses: "Subes a leer y la pregunta queda fuera de la vista. Allow tampoco dice qué estás permitiendo.", from: [{ label: "Es la tarjeta actual de Crew" }], View: InChat },
    { id: "anclado", name: "Anclado al composer", bet: "Apuesta a un solo lugar para contestar, siempre visible, con el verbo en el botón.", wins: "Hay que leer arriba para decidir, o prefieres contestar con palabras.", loses: "Tapa un trozo del chat mientras espera.", from: [{ label: "De cada 100 rechazos escritos, 64 pedían otra cosa: por eso Not now te deja escribiendo", url: "https://arxiv.org/abs/2612.36092" }, { label: "Apple: el botón nombra la acción", url: "https://developer.apple.com/design/human-interface-guidelines/alerts" }], View: Docked },
    { id: "lote", name: "Varios de una vez", bet: "Apuesta a que ir chat por chat para decir que sí es lo que más cansa de tener varios agentes.", wins: "Tres agentes te esperan y estás en el chat de una cuarta.", loses: "Invita a aprobar en serie sin leer. Por eso no hay un botón de aprobar todo.", from: [{ label: "Factory junta a los que esperan en un grupo", shot: "calm/factory-product.png" }, { label: "93 % de aprobaciones, según Anthropic", url: "https://www.anthropic.com/engineering/claude-code-auto-mode" }], View: Batch },
    { id: "vista", name: "Con la consecuencia", bet: "Apuesta a que uno decide mejor viendo el resultado que leyendo una descripción.", wins: "Lo que sale es público o difícil de recoger: una página, un correo.", loses: "Permisos pequeños y frecuentes: ocupa media pantalla para decir que sí.", from: [{ label: "NN/g: deshacer sirve más que confirmar", url: "https://www.nngroup.com/articles/confirmation-dialog/" }, { label: "Cursor muestra el documento antes de construir", shot: "calm/cursor.png" }], View: Preview },
  ],
};
