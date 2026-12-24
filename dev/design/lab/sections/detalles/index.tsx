import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Section } from "../../main";
import { setQuery, useMarks } from "../../store";
import { Mark } from "../../ui/ui";
import { MotionNote, type Bench } from "./bench";
import { area } from "./demos/area";
import { contraste } from "./demos/contraste";
import { curva } from "./demos/curva";
import { deshacer } from "./demos/deshacer";
import { espera } from "./demos/espera";
import { esquinas } from "./demos/esquinas";
import { interrumpir } from "./demos/interrumpir";
import { origen } from "./demos/origen";
import { permiso } from "./demos/permiso";
import { presion } from "./demos/presion";
import { quieto } from "./demos/quieto";
import { sombras } from "./demos/sombras";
import { tooltips } from "./demos/tooltips";
import { trabajo } from "./demos/trabajo";
import { triangulo } from "./demos/triangulo";
import "./detalles.css";

const BENCHES: Bench[] = [triangulo, tooltips, area, interrumpir, curva, origen, presion, esquinas, quieto, sombras, contraste, deshacer, espera, trabajo, permiso];
const GROUPS = [...new Set(BENCHES.map((b) => b.group))];
const SPOT = "taller.detalles";
const INK = { si: "var(--l-yes)", partes: "var(--l-some)", no: "var(--l-no)" };

function Detalles() {
  const scroll = useRef<HTMLDivElement>(null);
  const index = useRef<HTMLElement>(null);
  const [at, setAt] = useState(BENCHES[0]!.id);
  const marks = useMarks();

  // Back where the person was; an address with another bench in it wins.
  useLayoutEffect(() => {
    const el = scroll.current!;
    const wanted = new URLSearchParams(location.hash.split("?")[1]).get("d");
    const saved = JSON.parse(sessionStorage.getItem(SPOT) ?? "null") as { id: string; y: number } | null;
    const go = () => { if (saved && (!wanted || wanted === saved.id)) el.scrollTop = saved.y; else if (wanted) el.querySelector(`#det-${CSS.escape(wanted)}`)?.scrollIntoView({ block: "start" }); };
    go();
    let mine = true;
    void document.fonts.ready.then(() => mine && go());
    return () => { mine = false; };
  }, []);
  useEffect(() => {
    const el = scroll.current!;
    let last = "";
    const see = () => {
      const line = el.getBoundingClientRect().top + el.clientHeight * 0.35;
      const sections = [...el.querySelectorAll<HTMLElement>(".d-bench")];
      const end = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
      const here = end ? sections.at(-1)! : sections.filter((s) => s.getBoundingClientRect().top <= line).at(-1) ?? sections[0]!;
      const id = here.id.slice(4);
      sessionStorage.setItem(SPOT, JSON.stringify({ id, y: el.scrollTop }));
      if (id !== last) { last = id; setAt(id); setQuery({ d: id }); }
    };
    let frame = 0;
    const on = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(see); };
    el.addEventListener("scroll", on, { passive: true });
    on();
    return () => { cancelAnimationFrame(frame); el.removeEventListener("scroll", on); };
  }, []);
  // On a narrow screen the index is a strip: the current name stays in it.
  useEffect(() => { const strip = index.current!; const b = strip.querySelector<HTMLElement>("[aria-current]"); if (b && strip.scrollWidth > strip.clientWidth) strip.scrollTo({ left: b.offsetLeft - 40 }); }, [at]);

  const go = (id: string) => scroll.current!.querySelector<HTMLElement>(`#det-${id}`)?.scrollIntoView({ block: "start" });
  return (
    <div className="d-page">
      <nav ref={index} className="d-index" aria-label="Detalles" onKeyDown={(e) => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const all = [...e.currentTarget.querySelectorAll("button")];
        all[(all.indexOf(e.target as HTMLButtonElement) + step + all.length) % all.length]?.focus();
      }}>
        {GROUPS.map((g) => (
          <div key={g} role="group" aria-label={g}>
            <span>{g}</span>
            {BENCHES.filter((b) => b.group === g).map((b) => {
              const v = marks[`det:${b.id}`]?.v;
              return <button key={b.id} type="button" aria-current={b.id === at || undefined} onClick={() => go(b.id)}>{b.name}{v && <i style={{ background: INK[v] }} title="Marcado" />}</button>;
            })}
          </div>
        ))}
      </nav>
      <div ref={scroll} className="d-scroll" tabIndex={-1}>
        <div className="d-column">
          <header className="d-top">
            <h1 className="l-h1">Por qué una app se siente bien</h1>
            <p className="l-lead">Casi nunca es el color. Son decisiones pequeñas que evitan un error, una espera o una duda, y casi todas tienen una razón que se puede probar con la mano. Cada ejemplo es una pieza de Crew hecha dos veces: usa las dos y mira qué te pasa.</p>
            <dl className="d-key">
              <div><dt>Estudio</dt><dd>alguien lo midió con personas</dd></div>
              <div><dt>Guía de plataforma</dt><dd>lo piden Apple, la W3C o la librería que usamos</dd></div>
              <div><dt>Oficio</dt><dd>lo recomienda gente con buen ojo, sin medición</dd></div>
            </dl>
            <MotionNote />
          </header>
          {BENCHES.map((b) => <View key={b.id} b={b} />)}
        </div>
      </div>
    </div>
  );
}

/** The words between backticks are code, and stay in one line. */
const text = (s: string) => s.split("`").map((t, i) => (i % 2 ? <code key={i}>{t}</code> : t));

const View = memo(function View({ b }: { b: Bench }) {
  return (
    <section id={`det-${b.id}`} className="d-bench" aria-labelledby={`h-${b.id}`}>
      <header>
        <h2 className="l-h2" id={`h-${b.id}`}>{b.title}</h2>
        <Mark id={`det:${b.id}`} title={b.title} />
      </header>
      <b.Demo />
      <div className="d-foot">
        <div><h3>Por qué</h3><p>{text(b.why)}</p></div>
        <div><h3>Para recordar</h3><p><strong>{b.number[0]}</strong>{text(b.number[1])}</p></div>
        <div><h3>{b.crew[0] === "Sí" ? "En Crew, sí" : b.crew[0] === "Solo en parte" ? "En Crew, solo en parte" : "En Crew no vale la pena"}</h3><p>{text(b.crew[1])}</p></div>
        <ul className="d-proof">
          {b.proof.map((p) => <li key={p.kind + p.says}><b>{p.kind}</b> {p.says} {p.links.map(([label, url]) => <a key={url} className="l-link" href={url} target="_blank" rel="noreferrer">{label}</a>)}</li>)}
        </ul>
      </div>
    </section>
  );
});

export const section: Section = { path: "detalles", name: "Detalles", order: 4, Page: Detalles };
