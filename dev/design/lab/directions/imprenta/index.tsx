import heade from "../../../art/heade.jpg";
import homer from "../../../art/homer.jpg";
import storm from "../../../art/storm.jpg";
import { rgb, type DitherOptions } from "../../gfx/dither";
import { Dither } from "../../gfx/Dither";
import type { Direction, SlotProps } from "../../types";
import trama from "../trama";
import "./imprenta.css";

const PICS: Record<string, { src: string; look: Partial<DitherOptions> }> = {
  costa: { src: storm, look: { focus: [0.5, 0], zoom: 1.12, contrast: 1.35, brightness: 0.22 } },
  bahia: { src: heade, look: { focus: [0.5, 0.35], zoom: 1.1, contrast: 1.4, brightness: 0.24 } },
  mar: { src: homer, look: { focus: [0.5, 0.45], zoom: 1.15, contrast: 1.4, brightness: 0.16 } },
};
const INK: Record<string, [string, string]> = { azul: ["#28435c", "#8fb2cf"], bosque: ["#2c4a3c", "#93bda5"], vino: ["#6b2d3a", "#d79aa6"], grafito: ["#33363a", "#b4b8bd"] };

/** An engraving: one line per row that gets thicker where the picture is dark. */
const Canvas = ({ theme, view, variants, live }: SlotProps) => {
  if (view !== "start") return null;
  const p = PICS[variants.lamina ?? "costa"]!;
  const dark = theme === "dark";
  return <Dither className="imprenta-pic" src={p.src} live={live} {...p.look} {...(dark ? { brightness: (p.look.brightness ?? 0) - 0.3 } : {})} pattern="lineas" cell={5} invert={!dark} paper={rgb(dark ? "#13161a" : "#fcfcfa")} ink={rgb(INK[variants.tinta ?? "azul"]![dark ? 1 : 0]!)} />;
};

export default {
  id: "imprenta",
  name: "Imprenta",
  term: "engraving, one-ink print, editorial chat",
  line: "Papel frío y una sola tinta. Un grabado te recibe, y lo que escribe el agente se lee como una página.",
  native: "light",
  layout: "flat",
  mix: [
    { from: "trama", what: "La imagen impresa del inicio, aquí como grabado de líneas, y las celdas que indican trabajo." },
    { from: "papel", what: "La respuesta del agente con letra de libro, y las reglas finas en lugar de cajas." },
    { from: "humo", what: "Un solo tinte para todo, con distinta fuerza." },
  ],
  thesis:
    "Es la más distinta a las demás apps de agentes. La idea es una imprenta con una sola tinta: el logo, los botones, el grabado y los números salen del mismo color. El agente escribe con letra de libro y tú con la de la interfaz, así se sabe quién habla sin burbujas de colores ni nombres repetidos.",
  levers: [
    { name: "Una sola tinta", what: "Azul de imprenta en el grabado, el botón principal, lo elegido y la hora. Los estados son la única excepción.", why: "Con una tinta no hay combinaciones que puedan salir mal, y el conjunto se reconoce en cualquier recorte." },
    { name: "Dos voces, dos letras", what: "El agente en Source Serif 4 a 15.5 px. Tú y la interfaz en Hanken Grotesk.", why: "Los textos largos son del agente. La letra con remates guía mejor el renglón y marca quién habla." },
    { name: "Grabado, no puntos", what: "La imagen son líneas horizontales que engordan en lo oscuro, como en un billete.", why: "La trama de puntos ya se ve en todas partes. La de líneas se siente más fina y combina con las reglas de la página." },
    { name: "Reglas en lugar de cajas", what: "Las secciones se separan con una línea de 1 px. Solo tienen caja el campo y lo que te pide una decisión.", why: "Cuando casi nada tiene caja, la caja llama la atención sin necesitar color." },
  ],
  wins: ["Personalidad clara desde la primera pantalla", "Muy cómoda para leer informes largos", "Barata: el grabado se dibuja una vez y se queda quieto"],
  risks: ["Puede sentirse literaria para quien quiere una herramienta rápida", "Dos letras piden disciplina: la de libro solo va en las respuestas", "El grabado depende de elegir bien la imagen"],
  where: "El grabado del inicio y las dos letras funcionan por separado en cualquier otro estilo.",
  refs: [
    { label: "Hermes: grabado por fuera, app callada por dentro", url: "https://hermes-agent.nousresearch.com/", shot: "dither/hermes-nous.png" },
    { label: "Dia: el informe como documento", shot: "calm/dia-product.png" },
    { label: "Every: la letra hace el trabajo", url: "https://every.to/", shot: "other/every-editorial.png" },
  ],
  variants: [
    { key: "tinta", label: "Tinta", options: [{ id: "azul", label: "Azul" }, { id: "bosque", label: "Bosque" }, { id: "vino", label: "Vino" }, { id: "grafito", label: "Grafito" }] },
    { key: "lamina", label: "Lámina", options: [{ id: "costa", label: "Costa" }, { id: "bahia", label: "Bahía" }, { id: "mar", label: "Mar" }] },
  ],
  slots: { Canvas, Working: trama.slots.Working, Quota: trama.slots.Quota },
  swatches: { light: ["#f2f3f2", "#fcfcfa", "#28435c", "#8a99a6", "#1c2126"], dark: ["#0e1114", "#13161a", "#8fb2cf", "#4b5b69", "#eceef0"] },
} satisfies Direction;
