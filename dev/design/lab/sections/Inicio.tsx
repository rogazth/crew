import { ArrowRight } from "lucide-react";
import { directionOf } from "../directions";
import { Crew } from "../scene/Crew";
import { href, useLabTheme, useMarks } from "../store";
import { Mark, Scaled } from "../ui/ui";
import "./inicio.css";

const PATH: { to: string; name: string; time: string; what: string }[] = [
  { to: href("direcciones"), name: "Mira las tres propuestas", time: "5 min", what: "Ábrelas, escribe en el chat, aprieta Allow, cambia el tema. Cada una explica por qué es así." },
  { to: href("comparar", { a: "sala", b: "imprenta" }), name: "Compara dos con la línea", time: "3 min", what: "La misma pantalla partida en dos. Lo que cambia salta a la vista sin mover los ojos." },
  { to: href("ideas"), name: "Elige cómo se organiza cada pieza", time: "10 min", what: "Sidebar, inicio, composer, permisos: varias estructuras que funcionan, con cualquier estilo puesto." },
  { to: href("decisiones"), name: "Revisa qué se abre dónde", time: "10 min", what: "Tu pregunta de los dialogs, contestada para 30 pantallas reales de Crew. Aprueba o rechaza cada cambio." },
];
const REST: { to: string; name: string; what: string }[] = [
  { to: href("componentes"), name: "Componentes", what: "Un botón o un menú en todos los estilos, lado a lado." },
  { to: href("texturas"), name: "Texturas", what: "Bancos con controles para hacer tu propia trama, vidrio, relieve o luz. Puedes subir una foto." },
  { to: href("detalles"), name: "Detalles", what: "Por qué una app se siente bien. Incluye el triángulo de los submenús, dibujado bajo tu cursor." },
  { to: href("vocabulario"), name: "Vocabulario", what: "Escribe lo que te molesta con tus palabras y sale el término, con una frase para pedírmelo." },
  { to: href("referencias"), name: "Referencias", what: "Lo que hacen otros y qué tomaría de cada uno." },
  { to: "/shell.html", name: "App shell", what: "La réplica de los cuatro layouts. Aquí solo entra lo que apruebes." },
];

export function Inicio() {
  const theme = useLabTheme();
  const marks = Object.keys(useMarks()).length;
  const sala = directionOf("sala");
  return (
    <div className="l-page s-page">
      <div className="s-top">
        <div>
          <h1 className="l-h1">Un lugar para decidir cómo se ve Crew</h1>
          <p className="l-lead">Mira, toca y marca. No hace falta saber los términos: con tus marcas y notas armo la siguiente vuelta, y lo aprobado pasa al app shell.</p>
          <ol className="s-path">
            {PATH.map((p, i) => <li key={p.name}><a href={p.to}><span className="s-n">{i + 1}</span><span><b>{p.name}</b><small>{p.what}</small></span><time>{p.time}</time></a></li>)}
          </ol>
        </div>
        <div className="s-pick">
          <Scaled as="a" href={href("direcciones/sala")} aria-label="Abrir Sala"><Crew direction={sala} theme={theme} view="start" /></Scaled>
          <div className="s-pick-head"><h2 className="l-h2">Lo que yo haría: Sala</h2><Mark id="dir:sala" title="Sala" /></div>
          <p>Un marco cálido que casi no se nota, papel opaco para leer y una sola idea propia: la luz de la pared se vuelve ámbar justo donde alguien te espera. El estilo ayuda a trabajar con varios agentes, que es para lo que existe Crew.</p>
          <p>De lo que te gusta, el vidrio y la trama quedan para lo que se mira un momento: menús, inicio, el signo de trabajo. Detrás de un chat de ocho horas cansan, y en 2026 ya se ven en todas partes. El neumorfismo se queda en un solo lugar, el botón que decide algo.</p>
          <a className="l-btn" data-main href={href("direcciones/sala")}>Abrir Sala<ArrowRight /></a>
        </div>
      </div>
      <section className="s-rest">
        <h2 className="l-h2">Lo demás, para cuando quieras</h2>
        <ul>{REST.map((r) => <li key={r.name}><a href={r.to}><b>{r.name}</b><span>{r.what}</span></a></li>)}</ul>
        {marks > 0 && <p className="l-dim">Llevas {marks} {marks === 1 ? "marca" : "marcas"}. <a className="l-link" href={href("marcas")}>Verlas</a></p>}
      </section>
    </div>
  );
}
