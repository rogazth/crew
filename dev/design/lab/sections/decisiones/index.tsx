import { ArrowRight, Undo2 } from "lucide-react";
import { useRef } from "react";
import type { Section } from "../../main";
import { setQuery, useRoute } from "../../store";
import { Mark, Page, Seg } from "../../ui/ui";
import { LUGARES, PREGUNTAS, decidir, siCambiaras, type Clave, type Lugar, type Respuestas } from "./reglas";
import { GRUPOS, SUPERFICIES, cambia, type Seguro, type Superficie } from "./superficies";
import { Ventana, type Dibujo } from "./Ventana";
import "./decisiones.css";

const SEGURO: Record<Seguro, string> = { mucho: "Muy seguro", bastante: "Bastante seguro", poco: "Poco seguro" };
const etiqueta = (clave: Clave, valor: string) => PREGUNTAS.find((p) => p.id === clave)!.opciones.find((o) => o.id === valor)!.label;
const corta = (clave: Clave) => PREGUNTAS.find((p) => p.id === clave)!.corta;
const lista = (xs: string[]) => new Intl.ListFormat("es", { type: "conjunction" }).format(xs);

const INICIAL = SUPERFICIES.find((s) => s.id === "rutina")!;
/** Las respuestas viven en la dirección: se puede volver a ellas o mandarlas. */
function useRespuestas() {
  const { query } = useRoute();
  const cargada = query.de === "ninguna" ? undefined : (SUPERFICIES.find((s) => s.id === query.de) ?? INICIAL);
  const base = (cargada ?? INICIAL).r;
  const r = Object.fromEntries(PREGUNTAS.map((p) => [p.id, p.opciones.some((o) => o.id === query[p.id]) ? query[p.id] : base[p.id]])) as unknown as Respuestas;
  const tocada = PREGUNTAS.some((p) => r[p.id] !== base[p.id]);
  return { r, cargada, tocada };
}
const limpia = Object.fromEntries(PREGUNTAS.map((p) => [p.id, undefined]));
const cargar = (id: string) => setQuery({ ...limpia, de: id });

function Guia() {
  const { r, cargada, tocada } = useRespuestas();
  const d = decidir(r);
  const lugar = LUGARES[d.lugar];
  const pon = (clave: Clave, valor: string) => setQuery({ [clave]: valor });
  return (
    <div className="q-guia">
      <div className="q-preguntas">
        <label className="q-cargar">
          <span>Prueba con algo real de Crew</span>
          <select value={cargada?.id} onChange={(e) => cargar(e.target.value)}>
            {GRUPOS.map((g) => <optgroup key={g.id} label={g.nombre}>{SUPERFICIES.filter((s) => s.grupo === g.id).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</optgroup>)}
          </select>
          <button type="button" className="l-btn" disabled={!tocada} onClick={() => cargar(cargada!.id)}><Undo2 />Como estaba</button>
        </label>
        {PREGUNTAS.map((p) => (
          <div key={p.id} className="q-pregunta" data-decide={d.deciden.includes(p.id) || undefined}>
            <span>{p.q}</span>
            <Seg label={p.q} value={r[p.id] as string} options={p.opciones} onChange={(v) => pon(p.id, v)} />
          </div>
        ))}
        <p className="q-leyenda l-small l-dim"><i />Las preguntas con punto son las que han decidido.</p>
      </div>
      <div className="q-sale">
        <Ventana lugar={d.lugar} label={`${lugar.nombre}: ${lugar.que}`} />
        <div className="q-respuesta" aria-live="polite">
          <h2 className="l-h2">{lugar.nombre} <span className="l-dim">{lugar.en}</span></h2>
          <p>{lugar.que}</p>
          <p className="q-porque">{d.regla.porque}</p>
          {d.cuidados.length > 0 && <ul className="q-cuidados">{d.cuidados.map((c) => <li key={c}>{c}</li>)}</ul>}
          {cargada && !tocada && <Comparado s={cargada} sale={d.lugar} />}
        </div>
        <div className="q-otros">
          <span className="l-small l-dim">Qué lo cambiaría</span>
          <div>
            {siCambiaras(r).map((o) => (
              <button key={o.lugar} type="button" onClick={() => pon(o.clave, o.valor)}>
                <Ventana mini lugar={o.lugar} />
                <span><b>{LUGARES[o.lugar].nombre}</b>{corta(o.clave)}: {etiqueta(o.clave, o.valor).toLowerCase()}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Comparado({ s, sale }: { s: Superficie; sale: Lugar }) {
  const hoy = s.hoyNombre ?? LUGARES[s.hoy].nombre;
  if (s.excepcion) return <p className="q-comparado">{s.excepcion}</p>;
  return <p className="q-comparado">{s.a ? <>Hoy Crew usa otra cosa: <b>{hoy.toLowerCase()}</b>.</> : <>Crew ya lo hace así{s.arreglo ? `, con algo que arreglar. ${s.arreglo}` : "."}</>}{sale !== (s.a ?? s.hoy) && " La guía y mi propuesta no coinciden."}</p>;
}

/* Las cinco que más cambian el día a día, dibujadas. */
interface Caso { id: string; antes: { lugar: Lugar | "tapa"; dibujo?: Dibujo; titulo: string }; despues: { lugar: Lugar; dibujo?: Dibujo; titulo: string }; pierdes: string; ganas: string }
const CASOS: Caso[] = [
  { id: "rutina", antes: { lugar: "pagina", titulo: "New routine" }, despues: { lugar: "panel", titulo: "New routine" }, pierdes: "El chat desaparece. Pulsar otra sesión borra lo escrito.", ganas: "Escribes mirando el chat. Lo escrito se queda si te vas." },
  { id: "shell", antes: { lugar: "tapa", titulo: "npm run build" }, despues: { lugar: "panel", dibujo: "terminal", titulo: "npm run build" }, pierdes: "La salida se queda con el sitio de la conversación.", ganas: "Lees la salida y contestas a la vez." },
  { id: "bot", antes: { lugar: "dialogo", titulo: "Iris" }, despues: { lugar: "panel", titulo: "Iris" }, pierdes: "Un velo apaga el chat del bot que estás afinando.", ganas: "Cambias la descripción y pruebas en el mismo chat." },
  { id: "ajustes-workspace", antes: { lugar: "dialogo", dibujo: "secciones", titulo: "Workspace settings" }, despues: { lugar: "pagina", dibujo: "secciones", titulo: "Settings" }, pierdes: "Secciones dentro de un diálogo, y diálogos encima.", ganas: "Se abre como Services y Routines, sus dos vecinos." },
  { id: "borrar", antes: { lugar: "dialogo", dibujo: "borrar", titulo: "Delete session?" }, despues: { lugar: "aviso", dibujo: "deshacer", titulo: "Session deleted" }, pierdes: "Pregunta siempre, y Enter borra sin leer.", ganas: "Borra ya. Si te equivocaste, Undo." },
];

function Cinco() {
  return (
    <section className="q-cinco">
      <header><h2 className="l-h2">Las cinco que más se notarían</h2></header>
      {CASOS.map((c) => {
        const s = SUPERFICIES.find((x) => x.id === c.id)!;
        return (
          <article key={c.id}>
            <div className="q-caso-texto">
              <h3>{s.nombre}</h3>
              <p>{s.porque}</p>
              {s.duda && <p className="l-dim l-small">La duda: {s.duda}</p>}
              <Mark id={`dec:${s.id}`} title={`Decisión: ${s.nombre}, ${propuesta(s)}`} />
            </div>
            <figure><Ventana tono="hoy" {...c.antes} label={`Hoy: ${c.pierdes}`} /><figcaption><b>Hoy</b>{c.pierdes}</figcaption></figure>
            <figure><Ventana {...c.despues} label={`Propuesta: ${c.ganas}`} /><figcaption><b>{LUGARES[c.despues.lugar].nombre}</b>{c.ganas}</figcaption></figure>
          </article>
        );
      })}
    </section>
  );
}

const propuesta = (s: Superficie) => (s.a ? LUGARES[s.a].cambia : s.arreglo ? "mismo lugar, con un arreglo" : "queda igual");
const mayuscula = (t: string) => t[0]!.toUpperCase() + t.slice(1);

function Fila({ s, onGuia }: { s: Superficie; onGuia: () => void }) {
  return (
    <li className="q-fila">
      <div className="q-viaje">
        <Ventana mini tono={s.a ? "hoy" : "nuevo"} lugar={s.id === "shell" ? "tapa" : s.hoy} />
        {s.a && <><ArrowRight /><Ventana mini lugar={s.a} /></>}
      </div>
      <div className="q-fila-texto">
        <h3>{s.nombre}<span data-v={s.a ? "cambia" : s.arreglo ? "arreglo" : "igual"}>{mayuscula(propuesta(s))}</span></h3>
        <div>
          <div>
            <p><b>Hoy</b>{s.hoyTexto}</p>
            {(s.aTexto ?? s.arreglo) && <p className="q-hacer"><b>{s.a ? "Propuesta" : "El arreglo"}</b>{s.aTexto ?? s.arreglo}</p>}
          </div>
          <div>
            <p><b>Por qué{s.decide && <em><i />{corta(s.decide)}</em>}</b>{s.porque}</p>
            {(s.duda ?? s.excepcion) && <p><b>{s.duda ? "La duda" : "La excepción"}</b>{s.duda ?? s.excepcion}</p>}
          </div>
        </div>
        <footer><span>{SEGURO[s.seguro]}</span><code>{s.archivo}</code><button type="button" onClick={() => { cargar(s.id); onGuia(); }}>Ver en la guía</button></footer>
      </div>
      <Mark id={`dec:${s.id}`} title={`Decisión: ${s.nombre}, ${propuesta(s)}`} />
    </li>
  );
}

function Decisiones() {
  const { query } = useRoute();
  const solo = query.solo === "cambia";
  const arriba = useRef<HTMLDivElement>(null);
  const mueve = SUPERFICIES.filter((s) => s.a).length;
  const arregla = SUPERFICIES.filter((s) => !s.a && s.arreglo).length;
  const igual = SUPERFICIES.length - mueve - arregla;
  return (
    <Page title="¿Por qué se abre ahí?" lead="Un diálogo apaga todo lo demás. Solo vale la pena si nada puede seguir sin tu respuesta, o si la tarea es corta, rara y no necesita nada de lo que tapa. Contesta y mira a dónde va cada cosa.">
      <div ref={arriba} style={{ scrollMarginTop: 20 }}><Guia /></div>
      <Cinco />
      <section>
        <header className="q-cabeza">
          <div>
            <h2 className="l-h2">Todo lo que Crew abre hoy</h2>
            <p>{lista([`${mueve} cambian de lugar`, `${arregla} se quedan con un arreglo`, `${igual} quedan igual`])}. Lo que digo de hoy está comprobado en el código. Aprueba o rechaza cada una.</p>
          </div>
          <Seg label="Qué se muestra" value={solo ? "cambia" : "todo"} onChange={(v) => setQuery({ solo: v === "cambia" ? "cambia" : undefined })} options={[{ id: "todo", label: `Todo (${SUPERFICIES.length})` }, { id: "cambia", label: `Solo lo que cambia (${mueve + arregla})` }]} />
        </header>
        {GRUPOS.map((g) => {
          const suyas = SUPERFICIES.filter((s) => s.grupo === g.id && (!solo || cambia(s)));
          return suyas.length > 0 && <div key={g.id} className="q-grupo"><h2>{g.nombre}</h2><ul>{suyas.map((s) => <Fila key={s.id} s={s} onGuia={() => arriba.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })} />)}</ul></div>;
        })}
      </section>
    </Page>
  );
}

export const section: Section = { path: "decisiones", name: "Decisiones", order: 5, Page: Decisiones };
