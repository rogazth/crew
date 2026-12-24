import { useState } from "react";
import type { Section } from "../../main";
import { Mark, Page, Seg } from "../../ui/ui";
import "./referencias.css";

type Group = "Calma" | "Trama" | "Vidrio" | "Tacto" | "Técnico" | "Otros";
interface Ref { group: Group; shot: string; name: string; url?: string; take: string; leave?: string }
/* Screenshots live outside the repo, in ~/crew-design-refs. */
const REFS: Ref[] = [
  { group: "Calma", shot: "calm/factory-product.png", name: "Factory", url: "https://factory.ai/", take: "Agentes agrupados en Te esperan, Trabajando y En pausa, con un solo punto de color. Es la mejor idea que encontré para nuestro sidebar." },
  { group: "Calma", shot: "calm/hermes-product.png", name: "Hermes", url: "https://hermes-agent.nousresearch.com/", take: "Pensado para gente que no programa: el resultado llega como tarjeta y las respuestas posibles van numeradas, a un clic." },
  { group: "Calma", shot: "calm/cursor.png", name: "Cursor", url: "https://cursor.com/", take: "Hojas cálidas anidadas, y cada paso del agente es una línea gris que no compite con la respuesta." },
  { group: "Calma", shot: "calm/conductor-product.png", name: "Conductor", take: "Chat, campo y panel derecho casi sin marco. Una regla de marcas para saltar entre turnos." },
  { group: "Calma", shot: "calm/linear-ui-refresh.png", name: "Linear, su último rediseño", url: "https://linear.app/now", take: "Bajaron el brillo del sidebar, achicaron los íconos y quitaron separadores para que el contenido mande." },
  { group: "Calma", shot: "calm/dia-product.png", name: "Dia", take: "El informe de un agente presentado como documento, no como burbuja de chat." },
  { group: "Calma", shot: "calm/family-story.png", name: "Family", url: "https://benji.org/family-values", take: "Bandejas que cambian de tamaño según lo que preguntan, en lugar de una cadena de dialogs." },
  { group: "Trama", shot: "dither/claude-cowork-dot-halftone.png", name: "Claude Cowork", url: "https://claude.com/product/cowork", take: "Puntos de un solo color detrás de un aviso de estado. La versión amable de la trama." },
  { group: "Trama", shot: "dither/hermes-nous.png", name: "Hermes, su marca", url: "https://hermes-agent.nousresearch.com/", take: "Grabado ruidoso por fuera y una app muy callada por dentro. El patrón es la marca, no la interfaz." },
  { group: "Trama", shot: "dither/paper-shaders-image-dithering.png", name: "Paper Shaders", url: "https://shaders.paper.design/", take: "Cualquier foto se vuelve propia con dos colores. Licencia Apache 2.0, se puede usar." },
  { group: "Trama", shot: "dither/opencode.png", name: "OpenCode", url: "https://opencode.ai/", take: "Una esfera de puntos y nada más. Una textura, un lugar.", leave: "Letra de máquina en todo: aleja a quien no programa." },
  { group: "Trama", shot: "dither/reactbits-dither.png", name: "React Bits", take: "Muestra el límite: impresiona cinco segundos.", leave: "Animada y a pantalla completa no deja trabajar." },
  { group: "Vidrio", shot: "glass/apple-macos.png", name: "macOS", url: "https://www.apple.com/macos/", take: "Panel de asistente en vidrio al lado de un documento opaco: justo la división que necesita un chat." },
  { group: "Vidrio", shot: "glass/apple-hig-materials.png", name: "Guía de materiales de Apple", url: "https://developer.apple.com/design/human-interface-guidelines/materials", take: "La regla: vidrio para lo que flota (barras, menús), nunca para el contenido." },
  { group: "Vidrio", shot: "glass/kube-glass-switch.png", name: "kube.io", url: "https://kube.io/blog/liquid-glass-css-svg/", take: "La mejor explicación de cómo se dobla la luz, con controles para tocar." },
  { group: "Vidrio", shot: "glass/aave-glass.png", name: "Aave", url: "https://aave.com/design/building-glass-for-the-web", take: "Vidrio solo en controles pequeños: switch, slider y segmentado." },
  { group: "Vidrio", shot: "glass/liquid-glass-react.png", name: "liquid-glass-react", take: "Sirve de advertencia.", leave: "Texto sobre vidrio sobre foto: cuesta leer hasta en la demo." },
  { group: "Tacto", shot: "soft/bevel-toggle-lever.png", name: "Bevel, ajustes", url: "https://bevel-ui.vercel.app/", take: "Una lista de ajustes con palancas que da gusto tocar y sigue tranquila. Licencia MIT." },
  { group: "Tacto", shot: "soft/bevel-agent-panel.png", name: "Bevel, panel de agente", url: "https://bevel-ui.vercel.app/", take: "Un switch con tapa para lo peligroso: el objeto explica el riesgo.", leave: "El latón: es un juguete." },
  { group: "Tacto", shot: "soft/teenage-op1.png", name: "Teenage Engineering OP-1", url: "https://teenage.engineering/", take: "Teclas que se ven apretables casi sin color." },
  { group: "Tacto", shot: "soft/cult-ui-neumorph.png", name: "Cult UI", take: "La receta más usable de botón con cuerpo: borde inferior de 2 px hacia adentro y sombra teñida." },
  { group: "Tacto", shot: "soft/themesberg-neumorphism.png", name: "El neumorfismo de 2020", take: "Para recordar por qué murió.", leave: "No se distingue qué se puede apretar." },
  { group: "Técnico", shot: "futuristic/oxide-console.png", name: "Oxide", url: "https://console-preview.oxide.computer/", take: "Lo técnico sin disfraz: etiquetas de estado sobrias y tablas densas que descansan." },
  { group: "Técnico", shot: "futuristic/warp.png", name: "Warp", url: "https://www.warp.dev/", take: "Una cuadrícula como vista de flota: en cola, trabajando, esperando, listo. Buena idea para muchos agentes." },
  { group: "Técnico", shot: "futuristic/teenage-tp7.png", name: "TP-7", url: "https://teenage.engineering/", take: "Un instrumento negro con una sola luz. Precisión sin pantallas de película." },
  { group: "Técnico", shot: "futuristic/gridcn-tron.png", name: "Tema Tron", take: "Divertido un minuto.", leave: "Es un disfraz: todo brilla y nada importa." },
  { group: "Otros", shot: "other/ia-writer-hero.png", name: "iA Writer", url: "https://ia.net/writer", take: "Apaga todo menos la frase que escribes. Se podría hacer con el último turno del chat." },
  { group: "Otros", shot: "other/elevenlabs-orb.png", name: "ElevenLabs", take: "Una esfera con estados: quieta, escuchando, hablando.", leave: "La esfera brillante ya es el cliché de la IA." },
  { group: "Otros", shot: "other/posthog.png", name: "PostHog", url: "https://posthog.com/", take: "Una web entera como escritorio con ventanas: personalidad sin efectos caros." },
  { group: "Otros", shot: "other/every-editorial.png", name: "Every", url: "https://every.to/", take: "La letra y el espacio hacen todo el trabajo." },
];
const GROUPS: ("Todas" | Group)[] = ["Todas", "Calma", "Trama", "Vidrio", "Tacto", "Técnico", "Otros"];

function Referencias() {
  const [g, setG] = useState<(typeof GROUPS)[number]>("Todas");
  return (
    <Page title="Lo que hacen otros, y qué tomaría de cada uno" lead="Capturas de diciembre de 2026. Marca las que te muevan algo, aunque no sepas por qué: con varias marcas se ve el patrón. También puse ejemplos que no funcionan, porque enseñan más rápido.">
      <div style={{ marginBottom: 24 }}><Seg label="Grupo" value={g} options={GROUPS.map((id) => ({ id, label: id }))} onChange={setG} /></div>
      <div className="r-wall">
        {REFS.filter((r) => g === "Todas" || r.group === g).map((r) => (
          <article key={r.shot}>
            <a href={r.url ?? `/refs/${r.shot}`} target="_blank" rel="noreferrer" aria-label={`Abrir ${r.name}`}><img src={`/refs/${r.shot}`} alt="" loading="lazy" /></a>
            <header><h2 className="l-h3">{r.name}</h2><Mark id={`ref:${r.shot.replace(/\.\w+$/, "")}`} title={`Referencia: ${r.name}`} /></header>
            <p>{r.take}</p>
            {r.leave && <p data-leave>{r.leave}</p>}
          </article>
        ))}
      </div>
    </Page>
  );
}
export const section: Section = { path: "referencias", name: "Referencias", order: 7, Page: Referencias };
