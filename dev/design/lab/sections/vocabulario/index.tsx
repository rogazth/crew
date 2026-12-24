import { RotateCcw, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Section } from "../../main";
import { setQuery, useRoute } from "../../store";
import { Copy, Page, Range, Seg } from "../../ui/ui";
import { SINTOMAS, buscar, llano } from "./buscar";
import type { Muestra } from "./muestras";
import { GRUPOS, TERMINOS, type Termino } from "./terminos";
import "./vocabulario.css";

const A_LA_VISTA = 14;

function Probar({ m }: { m: Muestra }) {
  const [n, setN] = useState(0);
  const [si, setSi] = useState(true);
  const [num, setNum] = useState(m.tipo === "rango" ? m.inicial : 0);
  const [op, setOp] = useState(m.tipo === "opciones" ? m.opciones[0]!.id : "");
  const otra = () => setN((x) => x + 1);
  const repite = m.tipo !== "opciones" && m.repite && <button type="button" className="w-repite" aria-label="Repetir el movimiento" title="Repetir" onClick={otra}><RotateCcw /></button>;
  return (
    <>
      <div className="w-escena">{m.tipo === "con" ? <m.Ver v={si} n={n} /> : m.tipo === "rango" ? <m.Ver v={num} n={n} /> : <m.Ver v={op} n={n} />}{m.tipo === "con" && m.pista && <small className="w-pista">{m.pista}</small>}</div>
      <div className="w-mando">
        {m.tipo === "con" && <Seg label="Comparar" value={si ? "con" : "sin"} onChange={(v) => { setSi(v === "con"); otra(); }} options={[{ id: "sin", label: m.rotulos?.[0] ?? "Sin" }, { id: "con", label: m.rotulos?.[1] ?? "Con" }]} />}
        {m.tipo === "opciones" && <Seg label="Comparar" value={op} onChange={setOp} options={m.opciones} />}
        {m.tipo === "rango" && <Range label={m.rotulo} value={num} min={m.min} max={m.max} step={m.paso} unit={m.unidad} onChange={(v) => { setNum(v); if (m.repite) otra(); }} />}
        {repite}
      </div>
    </>
  );
}

function Ficha({ t }: { t: Termino }) {
  return (
    <article className="w-ficha" data-termino={t.id}>
      <Probar m={t.muestra} />
      <h3>{t.es}<span lang="en">{t.en}</span></h3>
      <p>{t.frase}</p>
      <div className="w-dilo"><span><b>Dilo así</b>{t.dilo}</span><Copy text={t.dilo} /></div>
    </article>
  );
}

function Vocabulario() {
  const { query } = useRoute();
  const texto = query.q ?? "";
  const pon = (q: string) => setQuery({ q: q || undefined });
  const [todos, setTodos] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const grupos = useRef<Record<string, HTMLElement | null>>({});
  const hallado = useMemo(() => buscar(texto, TERMINOS), [texto]);
  const [primero, ...otros] = hallado.sintomas;
  const busca = texto.trim() !== "";
  // "/" lleva al campo, como en la lista de sesiones de Crew.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "/" && !(e.target as HTMLElement).matches("input, textarea, select")) { e.preventDefault(); campo.current?.focus(); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  const chips = todos ? SINTOMAS : SINTOMAS.slice(0, A_LA_VISTA);
  const chip = (t: string) => <button key={t} type="button" aria-pressed={llano(texto).trim() === llano(t)} onClick={() => pon(llano(texto).trim() === llano(t) ? "" : t)}>{t}</button>;
  return (
    <Page title="Ponle nombre a lo que ves" lead="Escribe lo que te molesta, con tus palabras, y salen los términos que lo explican. Cada uno se puede tocar, y trae una frase lista para pedírmelo.">
      <div className="w-buscar">
        <label className="w-campo">
          <Search />
          <input ref={campo} type="search" value={texto} spellCheck={false} aria-label="Buscar un término o un síntoma" placeholder="Se ve apretado, no sé dónde mirar, sombra…" onChange={(e) => pon(e.target.value)} onKeyDown={(e) => e.key === "Escape" && pon("")} />
          {busca && <button type="button" aria-label="Borrar" onClick={() => { pon(""); campo.current?.focus(); }}><X /></button>}
        </label>
        <div className="w-chips" role="group" aria-label="Síntomas">
          {chips.map((s) => chip(s.t))}
          <button type="button" data-mas aria-expanded={todos} onClick={() => setTodos(!todos)}>{todos ? "Menos" : `${SINTOMAS.length - A_LA_VISTA} más`}</button>
        </div>
      </div>

      {busca ? (
        <section aria-live="polite">
          {primero && (
            <header className="w-diagnostico">
              <h2 className="l-h2">{primero.es}</h2>
              <p>Mira esto, en este orden.</p>
              {otros.length > 0 && <div className="w-chips"><span className="l-small l-dim">También se parece a</span>{otros.map((s) => chip(s.t))}</div>}
            </header>
          )}
          {hallado.terminos.length === 0 && <p className="w-nada">Nada con esas palabras. Prueba con una queja más corta, como «apretado», «borroso» o «lento».</p>}
          <div className="w-rejilla">{hallado.terminos.map((t) => <Ficha key={t.id} t={t} />)}</div>
        </section>
      ) : (
        <>
          <nav className="w-indice" aria-label="Grupos">{GRUPOS.map((g) => <button key={g} type="button" onClick={() => grupos.current[g]?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}>{g}</button>)}</nav>
          {GRUPOS.map((g) => (
            <section key={g} className="w-grupo" ref={(el) => void (grupos.current[g] = el)}>
              <h2 className="l-h2">{g}</h2>
              <div className="w-rejilla">{TERMINOS.filter((t) => t.grupo === g).map((t) => <Ficha key={t.id} t={t} />)}</div>
            </section>
          ))}
        </>
      )}
    </Page>
  );
}

export const section: Section = { path: "vocabulario", name: "Vocabulario", order: 6, Page: Vocabulario };
