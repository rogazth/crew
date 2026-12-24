import { ChevronLeft, ChevronRight, Columns2 } from "lucide-react";
import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DIRECTIONS, directionOf } from "../directions";
import { Crew, variantsOf } from "../scene/Crew";
import { href, setQuery, useLabTheme, useRoute } from "../store";
import type { Direction, Layout, Theme, View } from "../types";
import { Mark, Page, Scaled, Seg, ThemeSeg } from "../ui/ui";

const VIEWS: { id: View; label: string }[] = [{ id: "start", label: "Inicio" }, { id: "chat", label: "Chat" }, { id: "dialog", label: "Dialog" }, { id: "settings", label: "Ajustes" }];
/** Four little plans of the window: what floats is drawn rounded and apart. */
const plan = (rects: [number, number, number, number, number][]) => <svg viewBox="0 0 18 14" fill="none" stroke="currentColor" style={{ strokeWidth: 1.2, width: 18 }}>{rects.map(([x, y, w, h, r], i) => <rect key={i} x={x} y={y} width={w} height={h} rx={r} />)}</svg>;
const LAYOUTS: { id: Layout; label: string; icon: ReactNode }[] = [
  { id: "inset", label: "Inset", icon: plan([[0.6, 0.6, 16.8, 12.8, 2.5], [6, 2.4, 9.6, 9.2, 1.4]]) },
  { id: "flat", label: "Flat", icon: plan([[0.6, 0.6, 16.8, 12.8, 2.5], [6, 0.6, 0.01, 12.8, 0]]) },
  { id: "floating", label: "Floating", icon: plan([[0.6, 0.6, 5, 12.8, 1.8], [12.4, 0.6, 5, 12.8, 1.8]]) },
  { id: "island", label: "Island", icon: plan([[0.6, 0.6, 16.8, 12.8, 2.5], [2.4, 2.4, 4, 9.2, 1.4]]) },
];

export function Gallery() {
  const { query } = useRoute();
  const lab = useLabTheme();
  const view = (query.view as View) ?? "start";
  const theme = query.theme ?? "suyo";
  const card = (d: Direction) => {
    const t = theme === "suyo" ? d.native : (theme as Theme);
    return (
      <article key={d.id} className="l-dircard">
        <Scaled as="a" href={href(`direcciones/${d.id}`, { view, theme: t })} aria-label={`Abrir ${d.name}`}><Crew direction={d} theme={t} view={view} /></Scaled>
        <div>
          <div><h2 className="l-h2"><a href={href(`direcciones/${d.id}`, { view, theme: t })}>{d.name}</a></h2><p>{d.line}</p>{d.mix && <p className="l-small l-dim" style={{ marginTop: 4 }}>{d.mix.map((m) => directionOf(m.from)?.name).join(" + ")}</p>}</div>
          <Mark id={`dir:${d.id}`} title={d.name} />
        </div>
      </article>
    );
  };
  return (
    <Page
      title="La misma pantalla de Crew, vestida de formas distintas"
      lead="Nada cambia de lugar entre una y otra: cambian la letra, el color, la profundidad, la textura y cómo se mueve. Así, si una te gusta más, es por el estilo y no por el contenido. Entra a cada una para usarla y leer por qué está hecha así."
    >
      <div style={{ display: "flex", gap: 14, marginBottom: 26, flexWrap: "wrap" }}>
        <Seg label="Pantalla" value={view} options={VIEWS} onChange={(v) => setQuery({ view: v })} />
        <Seg label="Tema" value={theme} options={[{ id: "suyo", label: "Su mejor tema" }, { id: "light", label: "Claro" }, { id: "dark", label: "Oscuro" }]} onChange={(t) => setQuery({ theme: t === "suyo" ? undefined : t })} />
        <a className="l-btn" href={href("comparar", { a: DIRECTIONS[0]?.id, b: DIRECTIONS[1]?.id })}><Columns2 />Comparar dos</a>
      </div>
      <section style={{ marginBottom: 56 }} data-lab={lab}>
        <h2 className="l-h2" style={{ marginBottom: 6 }}>Tres propuestas mías</h2>
        <p className="l-lead" style={{ maxWidth: 720, marginBottom: 20 }}>Mezclas con lo mejor de los estilos de abajo. Empieza por estas: si una te convence en un 70 %, ya tenemos dirección.</p>
        <div className="l-grid" data-three>{DIRECTIONS.filter((d) => d.mix).map(card)}</div>
      </section>
      <h2 className="l-h2" style={{ marginBottom: 20 }}>Los estilos, puros</h2>
      <div className="l-grid">{DIRECTIONS.filter((d) => !d.mix).map(card)}</div>
    </Page>
  );
}

function useStage(d: Direction) {
  const { query } = useRoute();
  return {
    view: (query.view as View) ?? "start",
    theme: (query.theme as Theme) ?? d.native,
    layout: (query.layout as Layout) ?? d.layout,
    variants: variantsOf(d, query),
  };
}

export function Stage({ id }: { id: string }) {
  const d = directionOf(id) ?? DIRECTIONS[0];
  if (!d) return null;
  return <StageOf key={d.id} d={d} />;
}
function StageOf({ d }: { d: Direction }) {
  const { view, theme, layout, variants } = useStage(d);
  const { query } = useRoute();
  const why = query.porque !== "no";
  const i = DIRECTIONS.indexOf(d);
  const to = (n: number) => href(`direcciones/${DIRECTIONS[(i + n + DIRECTIONS.length) % DIRECTIONS.length]!.id}`, { view, porque: query.porque });
  return (
    <div className="l-stage">
      <div className="l-tools">
        <a className="l-btn" style={{ padding: "0 8px" }} href={to(-1)} aria-label="Estilo anterior"><ChevronLeft /></a>
        <a className="l-btn" style={{ padding: "0 8px", marginLeft: -8 }} href={to(1)} aria-label="Estilo siguiente"><ChevronRight /></a>
        <strong>{d.name}</strong>
        <Seg label="Pantalla" value={view} options={VIEWS} onChange={(v) => setQuery({ view: v })} />
        <Seg label="Layout" icons value={layout} options={LAYOUTS} onChange={(l) => setQuery({ layout: l })} />
        <ThemeSeg value={theme} onChange={(t) => setQuery({ theme: t })} />
        <button type="button" className="l-btn" aria-pressed={why} onClick={() => setQuery({ porque: why ? "no" : undefined })}>Por qué</button>
        {d.variants?.map((v) => (
          <div key={v.key} className="l-pick"><span>{v.label}</span><Seg label={v.label} value={variants[v.key]!} options={v.options} onChange={(x) => setQuery({ [v.key]: x })} /></div>
        ))}
      </div>
      <div className="l-frame"><div className="l-window"><Crew direction={d} theme={theme} view={view} layout={layout} variants={variants} live onView={(v) => setQuery({ view: v })} /></div></div>
      {why && <Why d={d} theme={theme} />}
    </div>
  );
}

function Why({ d, theme }: { d: Direction; theme: Theme }) {
  return (
    <aside className="l-why" aria-label="Por qué">
      <section><div className="l-dim l-small">Se busca como: {d.term}</div><p>{d.thesis}</p><div className="l-swatches">{d.swatches[theme].map((c) => <i key={c} style={{ background: c }} title={c} />)}</div></section>
      <section><h3 className="l-h3">Tu opinión</h3><Mark id={`dir:${d.id}`} title={d.name} full /></section>
      {d.mix && <section><h3 className="l-h3">Qué toma de cada estilo</h3><ul className="l-levers">{d.mix.map((m) => <li key={m.from}><b><a className="l-link" href={href(`direcciones/${m.from}`)}>{directionOf(m.from)?.name}</a></b>{m.what}</li>)}</ul></section>}
      <section><h3 className="l-h3">Qué la hace ser así</h3><ul className="l-levers">{d.levers.map((l) => <li key={l.name}><b>{l.name}</b>{l.what}<em>{l.why}</em></li>)}</ul></section>
      <section><h3 className="l-h3">A favor y en contra</h3><ul className="l-list" data-kind="win">{d.wins.map((w) => <li key={w}>{w}</li>)}</ul><ul className="l-list" data-kind="risk">{d.risks.map((w) => <li key={w}>{w}</li>)}</ul></section>
      <section><h3 className="l-h3">Si solo quieres una parte</h3><p>{d.where}</p></section>
      <section><h3 className="l-h3">De dónde sale</h3><div className="l-refs">{d.refs.map((r) => { const inner = <>{r.shot && <img src={`/refs/${r.shot}`} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = "none")} />}<span>{r.label}</span></>; return r.url ? <a key={r.label} href={r.url} target="_blank" rel="noreferrer">{inner}</a> : <div key={r.label}>{inner}</div>; })}</div></section>
    </aside>
  );
}

/** Two styles in the same place, with a line you drag: what changes is seen without moving the eyes. */
export function Compare() {
  const { query } = useRoute();
  const a = directionOf(query.a) ?? DIRECTIONS[0];
  const b = directionOf(query.b) ?? DIRECTIONS[1] ?? a;
  const [x, setX] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  if (!a || !b) return null;
  const view = (query.view as View) ?? "chat";
  const theme = (query.theme as Theme) ?? "light";
  const pick = (key: "a" | "b", v: string) => <select aria-label={key === "a" ? "Izquierda" : "Derecha"} className="l-btn" value={v} onChange={(e) => setQuery({ [key]: e.target.value })}>{DIRECTIONS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>;
  const move = (cx: number) => { const r = box.current!.getBoundingClientRect(); setX(Math.min(98, Math.max(2, ((cx - r.left) / r.width) * 100))); };
  return (
    <div className="l-stage">
      <div className="l-tools">
        {pick("a", a.id)}<span className="l-dim">contra</span>{pick("b", b.id)}
        <Seg label="Pantalla" value={view} options={VIEWS} onChange={(v) => setQuery({ view: v })} />
        <Seg label="Layout" icons value={(query.layout as Layout) ?? "inset"} options={LAYOUTS} onChange={(l) => setQuery({ layout: l })} />
        <ThemeSeg value={theme} onChange={(t) => setQuery({ theme: t })} />
      </div>
      <div className="l-frame">
        <div className="l-compare" ref={box} style={{ "--x": `${x}%` } as CSSProperties}>
          <div className="l-side"><Crew direction={a} theme={theme} view={view} layout={(query.layout as Layout) ?? "inset"} live /></div>
          <div className="l-side" data-top><Crew direction={b} theme={theme} view={view} layout={(query.layout as Layout) ?? "inset"} live /></div>
          <button type="button" className="l-handle" aria-label="Mover la división" onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && move(e.clientX)} onKeyDown={(e) => { if (e.key === "ArrowLeft") setX((v) => Math.max(2, v - 4)); if (e.key === "ArrowRight") setX((v) => Math.min(98, v + 4)); }}><i /></button>
        </div>
      </div>
    </div>
  );
}
