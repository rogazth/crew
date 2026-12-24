import { ArrowLeft, Maximize2 } from "lucide-react";
import { Fragment, useMemo, type CSSProperties, type ReactNode } from "react";
import { DIRECTIONS, directionOf } from "../../directions";
import type { Section } from "../../main";
import { setQuery, useRoute } from "../../store";
import type { Theme } from "../../types";
import { Mark, Seg, ThemeSeg } from "../../ui/ui";
import { answer } from "./answer";
import { composer } from "./composer";
import { first } from "./first";
import { longwork } from "./longwork";
import { permission } from "./permission";
import { Dress, type Alt, type Piece } from "./shared";
import { sidebar } from "./sidebar";
import "./ideas.css";
import "./pieces.css";

const PIECES: Piece[] = [sidebar, first, composer, permission, longwork, answer];
const Bare = ({ children }: { children: ReactNode }) => <>{children}</>;

function Ideas() {
  const { query } = useRoute();
  const piece = PIECES.find((p) => p.id === query.pieza) ?? PIECES[0]!;
  const alone = piece.alts.find((a) => a.id === query.alt);
  const d = directionOf(query.estilo) ?? directionOf("sala") ?? DIRECTIONS[0];
  const theme = (query.theme as Theme) ?? d?.native ?? "light";
  const Frame = piece.Frame ?? Bare;
  const dress = useMemo(() => ({ d, theme, full: !!alone }), [d, theme, alone]);
  return (
    <Dress.Provider value={dress}>
      <div className="i-page" data-alone={alone ? "" : undefined}>
        <div className="i-bar">
          <Seg label="Pieza" value={piece.id} options={PIECES.map((p) => ({ id: p.id, label: p.name }))} onChange={(id) => { setQuery({ pieza: id, alt: undefined }); document.querySelector(".l-body")?.scrollTo(0, 0); }} />
          <span className="l-grow" />
          <div className="i-styles"><span>Estilo</span><Seg label="Estilo" value={d?.id ?? ""} options={DIRECTIONS.map((x) => ({ id: x.id, label: x.name }))} onChange={(id) => setQuery({ estilo: id, theme: query.theme })} /><ThemeSeg value={theme} onChange={(t) => setQuery({ theme: t })} /></div>
        </div>
        {!alone && (
          <header className="i-head">
            <div><h1 className="l-h1">{piece.name}</h1><p className="l-lead">{piece.question}</p></div>
            <section><h2 className="l-h3">Qué elegiría</h2>{piece.why.map((w) => <p key={w}>{w}</p>)}</section>
          </header>
        )}
        <Frame key={piece.id}>
          {alone ? <Alone piece={piece} alt={alone} key={alone.id} /> : (
            <div className="i-alts" style={{ "--cell": `${piece.cell}px`, "--high": `${piece.height}px` } as CSSProperties}>
              {piece.alts.map((a) => (
                <article key={a.id} data-wide={a.wide || undefined}>
                  <header><Head piece={piece} alt={a} /><button type="button" className="l-btn i-btn" aria-label={`Ampliar ${a.name}`} onClick={() => { setQuery({ alt: a.id }); document.querySelector(".l-body")?.scrollTo(0, 0); }}><Maximize2 /></button><Mark id={`idea:${piece.id}:${a.id}`} title={`${piece.name}: ${a.name}`} /></header>
                  <Fragment key={`${d?.id}`}><a.View /></Fragment>
                  <Notes alt={a} />
                </article>
              ))}
            </div>
          )}
        </Frame>
      </div>
    </Dress.Provider>
  );
}
const Head = ({ piece, alt }: { piece: Piece; alt: Alt }) => <h2 className="l-h2">{alt.name}{piece.pick.includes(alt.id) && <em>La que elegiría</em>}</h2>;
const Notes = ({ alt }: { alt: Alt }) => (
  <div className="i-notes">
    <p>{alt.bet}</p>
    <dl><div><dt>Gana cuando</dt><dd>{alt.wins}</dd></div><div><dt>Pierde cuando</dt><dd>{alt.loses}</dd></div></dl>
    <ul>{alt.from.map((f) => { const to = f.url ?? (f.shot && `/refs/${f.shot}`); return <li key={f.label}>{to ? <a href={to} target="_blank" rel="noreferrer">{f.shot && <img src={`/refs/${f.shot}`} alt="" loading="lazy" />}<span>{f.label}</span></a> : f.label}</li>; })}</ul>
  </div>
);
/** One alternative in the whole window, with its sidebar, and the others a click away. */
function Alone({ piece, alt }: { piece: Piece; alt: Alt }) {
  return (
    <div className="i-alone">
      <header>
        <button type="button" className="l-btn i-btn" onClick={() => setQuery({ alt: undefined })}><ArrowLeft />Todas</button>
        <Seg label="Alternativa" value={alt.id} options={piece.alts.map((a) => ({ id: a.id, label: a.name }))} onChange={(id) => setQuery({ alt: id })} />
        <span className="l-grow" />
        <Mark id={`idea:${piece.id}:${alt.id}`} title={`${piece.name}: ${alt.name}`} />
      </header>
      <alt.View />
    </div>
  );
}
export const section: Section = { path: "ideas", name: "Ideas", order: 3.5, Page: Ideas };
