import { ChevronRight, FileSpreadsheet, FileText, MessageSquareQuote, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Face, IconButton, Kbd, Working } from "../../scene/kit";
import { Fold, LabButton, Me, Say, Stage, Talk, Well, Win, useDress, type Piece } from "./shared";

/* The same finding, told three ways: what January costs. */
interface Cost { item: string; from: string; was: string; now: string; up: string; hits: string; note: string }
const COSTS: Cost[] = [
  { item: "Butter", from: "Nordmilk", was: "6.80", now: "7.55", up: "+11%", hits: "6 pastries", note: "They will hold 6.80 until February if we order 40 kg." },
  { item: "Cardamom", from: "Hansen", was: "31.00", now: "36.50", up: "+18%", hits: "Cardamom bun", note: "New harvest. The price is the same everywhere this year." },
  { item: "Flour", from: "Møller", was: "1.10", now: "1.15", up: "+5%", hits: "All the breads", note: "Applies from 12 January, not from the 1st." },
  { item: "Coffee", from: "Fjord Coffee", was: "14.20", now: "14.20", up: "Same", hits: "Drinks", note: "Fixed by contract until June." },
];
const OPTIONS = ["Raise the bun to 4.40", "Keep the prices and show me the margin", "Order the 40 kg of butter now"];
const Asked = () => <Me>What do the new supplier prices do to the winter menu?</Me>;

function useTalk() {
  const [text, setText] = useState("");
  const [log, setLog] = useState<{ said: string; quote?: string | undefined }[]>([]);
  const [quote, setQuote] = useState<string | undefined>();
  const say = (said: string) => { setLog((l) => [...l, { said, quote }]); setText(""); setQuote(undefined); };
  return { text, setText, log, quote, setQuote, say, send: () => say(text.trim()), clear: () => { setLog([]); setQuote(undefined); setText(""); } };
}
type T = ReturnType<typeof useTalk>;
const Rest = ({ t }: { t: T }) => (
  <>
    {t.log.map((l, i) => <div key={i} className="cw-me">{l.quote && <span className="ix-quoted">{l.quote}</span>}{l.said}</div>)}
    {t.log.length > 0 && <div className="cw-now"><Working size={16} /><span>Thinking it over</span></div>}
  </>
);
const Again = ({ t, more }: { t: T; more?: () => void }) => <LabButton disabled={!t.log.length} onClick={() => { t.clear(); more?.(); }}>Reiniciar</LabButton>;

/* ── Text ── */
function AsText() {
  const t = useTalk();
  return (
    <Stage strip={<Again t={t} />}>
      <Win title="Reply to suppliers" mark="codex">
        <Talk turn={t.log.length} dock={<Well model="GPT-6 Astra" value={t.text} onChange={t.setText} onSend={t.send} placeholder="Message Otto…" />}>
          <Asked />
          <Say>
            <p>Three of the four suppliers raise their prices in January. The cardamom bun suffers most: it uses both butter, up 11%, and cardamom, up 18%, so each one costs you 0.14 more to make.</p>
            <p>Flour goes up 5% from the 12th, which adds about one cent per slice of bread. Coffee stays the same until June because of the contract.</p>
            <p>Nordmilk offered to hold the old butter price until February if you order 40 kg now. You used 38 kg last January, so nothing would go to waste.</p>
            <p>You could raise the bun to 4.40, keep the prices and accept a smaller margin, or order the butter now. Which one do you prefer?</p>
          </Say>
          <Rest t={t} />
        </Talk>
      </Win>
    </Stage>
  );
}

/* ── Document ── */
function AsDocument() {
  const t = useTalk();
  const { full } = useDress();
  const [open, setOpen] = useState(true);
  const field = useRef<HTMLTextAreaElement>(null);
  const ask = (q: string) => { t.setQuote(q); field.current?.focus(); };
  const panel = open ? (
    <aside className="cw-panel ix-docpanel">
      <header className="cw-tabs"><span className="cw-tab" data-on><FileText /><b>January costs</b><button type="button" aria-label="Close tab" onClick={() => setOpen(false)}><X /></button></span></header>
      <article className="ix-doc" tabIndex={0} aria-label="January costs">
        <h2>January costs</h2>
        <p className="ix-by"><Face bot="Otto" size={18} /><span>Otto, today at 10:16</span></p>
        <Block ask={ask} q="The cardamom bun costs 0.14 more to make"><p className="ix-lede">Three of four suppliers go up. The cardamom bun takes most of it: 0.14 more each.</p></Block>
        <h3>What changes</h3>
        <table><thead><tr><th scope="col">Per kilo</th><th scope="col">Now</th><th scope="col">January</th><th scope="col"><span className="ix-sr">Change</span></th></tr></thead><tbody>{COSTS.map((c) => <tr key={c.item}><th scope="row">{c.item}</th><td>{c.was}</td><td>{c.now}</td><td>{c.up}</td></tr>)}</tbody></table>
        <h3>On the menu</h3>
        <Block ask={ask} q="Six pastries use butter"><p>Six pastries use butter. Five of them lose two or three cents, which you can leave as they are. The bun also has cardamom, so its margin drops from 61% to 58%.</p></Block>
        <Block ask={ask} q="At 4.40 the bun recovers its margin"><p>At 4.40 the bun recovers its margin. Two bakeries nearby sell theirs at 4.50 and 4.80.</p></Block>
        <h3>The butter offer</h3>
        <Block ask={ask} q="Nordmilk holds 6.80 until February for 40 kg"><p>Nordmilk holds 6.80 until February for an order of 40 kg. Last January you used 38 kg, and it keeps for ten weeks in the cold room.</p></Block>
        <h3>Not checked</h3>
        <Block ask={ask} q="I did not find what Hansen charges for delivery"><p>I did not find what Hansen charges for delivery in January. Their email does not say.</p></Block>
      </article>
    </aside>
  ) : undefined;
  return (
    <Stage strip={<><Again t={t} more={() => setOpen(true)} /><span>Pasa el puntero por un párrafo del documento para preguntar por él.</span></>}>
      <Win title="Reply to suppliers" mark="codex" panel={panel} panelWidth={full ? 500 : 540} className="ix-with-doc">
        <Talk turn={t.log.length} dock={<Well model="GPT-6 Astra" field={field} value={t.text} onChange={t.setText} onSend={t.send} placeholder={t.quote ? "Ask about this" : "Message Otto…"} top={t.quote && <div className="ix-quote"><MessageSquareQuote /><span>{t.quote}</span><button type="button" className="k-ibtn" aria-label="Remove the quote" onClick={() => t.setQuote(undefined)}><X /></button></div>} />}>
          <Asked />
          <Say><p>Three of the four go up, and the cardamom bun takes most of it. I wrote it down with the numbers and the butter offer.</p></Say>
          <button type="button" className="cw-file ix-docfile" aria-expanded={open} onClick={() => setOpen(!open)}><span className="cw-file-icon"><FileText /></span><span><b>January costs</b><small>1 page</small></span><em>{open ? "Close" : "Open"}</em></button>
          <Rest t={t} />
        </Talk>
      </Win>
    </Stage>
  );
}
const Block = ({ children, q, ask }: { children: ReactNode; q: string; ask: (q: string) => void }) => <div className="ix-block">{children}<IconButton icon={MessageSquareQuote} label="Ask about this" onClick={() => ask(q)} /></div>;

/* ── Result ── */
function AsResult() {
  const t = useTalk();
  const [open, setOpen] = useState<string | null>(null);
  const answered = t.log.length > 0;
  const pick = (i: number) => { const o = OPTIONS[i]; if (o && !answered) t.say(o); };
  return (
    <Stage strip={<><Again t={t} /><span>Con el campo vacío, las teclas 1, 2 y 3 contestan.</span></>}>
      <Win title="Reply to suppliers" mark="codex">
        <Talk turn={t.log.length} dock={<Well model="GPT-6 Astra" value={t.text} onChange={t.setText} onSend={t.send} placeholder={answered ? "Message Otto…" : "Or say it your way"} onKey={(e) => { if (!t.text && !answered && /^[1-3]$/.test(e.key)) { e.preventDefault(); pick(+e.key - 1); } }} />}>
          <Asked />
          <Say><p>Three of the four go up. The cardamom bun takes most of it: 0.14 more each.</p></Say>
          <section className="ix-sheet ix-result" aria-label="January costs">
            <header><span className="cw-file-icon"><FileSpreadsheet /></span><b>January costs</b><small>per kilo</small></header>
            {COSTS.map((c) => (
              <div key={c.item}>
                <button type="button" aria-expanded={open === c.item} onClick={() => setOpen(open === c.item ? null : c.item)}><span>{c.item}</span><small>{c.hits}</small><b data-same={c.up === "Same" || undefined}>{c.up}</b><ChevronRight className="ix-chev" /></button>
                <Fold open={open === c.item}><p>{c.from}: {c.was === c.now ? c.now : `${c.was} to ${c.now}`}. {c.note}</p></Fold>
              </div>
            ))}
          </section>
          {!answered && <div className="ix-ask-free"><p>What do you want to do?</p><div className="ix-replies">{OPTIONS.map((o, i) => <button key={o} type="button" onClick={() => pick(i)}><Kbd>{i + 1}</Kbd><span>{o}</span></button>)}</div></div>}
          <Rest t={t} />
        </Talk>
      </Win>
    </Stage>
  );
}

export const answer: Piece = {
  id: "respuesta",
  name: "Respuesta",
  question: "Qué forma toma lo que te contesta un agente. En las tres es la misma información.",
  pick: ["resultado"],
  why: [
    "Elegiría la tarjeta con respuestas numeradas para todo lo que termina en una decisión. Se lee en dos segundos, el detalle está a un clic y contestar cuesta una tecla. En el texto, las mismas tres opciones están escondidas en el último párrafo.",
    "El documento es para lo que se guarda, se relee o se comparte, y para lo que pasa de una pantalla. Ahí el chat queda al lado para preguntar por un párrafo concreto.",
    "El texto sigue siendo lo normal para conversar. La forma la decide el contenido: si hay cifras y una elección, tarjeta; si hay secciones, documento.",
  ],
  cell: 520,
  height: 670,
  alts: [
    { id: "texto", name: "Texto en el chat", bet: "Apuesta a que leer una explicación seguida es la forma más natural de entender.", wins: "La respuesta es corta, o lo importante es el razonamiento.", loses: "Hay cifras que comparar o algo que decidir: queda enterrado entre párrafos.", from: [{ label: "Es lo que hace Crew hoy" }, { label: "Amelia Wattenberger: el chat solo esconde los resultados y no muestra qué se puede hacer", url: "https://wattenberger.com/thoughts/boo-chatbots" }], View: AsText },
    { id: "resultado", name: "Resultado y respuestas", bet: "Apuesta a que casi siempre quieres el dato y decidir, y a que contestar no debería costar una frase.", wins: "La respuesta tiene filas y termina en una pregunta.", loses: "La salida buena no está entre las tres: las opciones empujan a elegir una igual.", from: [{ label: "Hermes entrega tarjeta y respuestas numeradas", shot: "calm/hermes-product.png" }], View: AsResult },
    { id: "documento", name: "Documento al lado", bet: "Apuesta a que lo que vale la pena guardar no debe vivir en una burbuja de chat.", wins: "Vas a volver a leerlo, compartirlo o corregirlo por partes.", loses: "Era una respuesta de tres líneas: abrir un panel para eso es ceremonia.", from: [{ label: "Dia presenta el informe como página", shot: "calm/dia-product.png" }, { label: "Cursor abre el plan al lado del chat", shot: "calm/cursor.png" }], View: AsDocument, wide: true },
  ],
};
