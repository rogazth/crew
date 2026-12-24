import firs from "../../../art/firs.jpg";
import homer from "../../../art/homer.jpg";
import winter from "../../../art/winter.jpg";
import { rgb, type DitherOptions } from "../../gfx/dither";
import { Dither } from "../../gfx/Dither";
import type { Direction, SlotProps } from "../../types";
import trama from "../trama";
import "./vigia.css";

const PICS: Record<string, { src: string; look: Partial<DitherOptions> }> = {
  nubes: { src: firs, look: { focus: [0.5, 0.1], zoom: 1.05, contrast: 1.45, brightness: 0.1, saturation: 1.35 } },
  ocaso: { src: winter, look: { focus: [0.5, 0.2], zoom: 1.05, contrast: 1.35, brightness: 0.05, saturation: 1.45 } },
  mar: { src: homer, look: { focus: [0.5, 0.4], zoom: 1.05, contrast: 1.4, brightness: 0.04, saturation: 1.3 } },
};
/** One picture behind the whole window. It is seen sharp only where nobody reads. */
const Backdrop = ({ theme, variants, live, view }: SlotProps) => {
  const p = PICS[variants.imagen ?? "nubes"]!;
  const dark = theme === "dark";
  return <Dither className="vigia-pic" src={p.src} live={live} {...p.look} {...(dark ? {} : { brightness: (p.look.brightness ?? 0) + 0.14, saturation: 1.6 })} pattern="malla" cell={3} paper={rgb(dark ? "#0c0d0f" : "#f4f4f1")} invert={!dark} drift={view === "start" ? 10 : 0} />;
};

export default {
  id: "vigia",
  name: "Vigía",
  term: "frosted panels over a dithered scene",
  line: "Un paisaje de puntos detrás de paneles esmerilados. Nítido cuando descansas, solo un reflejo cuando trabajas.",
  native: "dark",
  layout: "floating",
  mix: [
    { from: "trama", what: "El cuadro pasado por la malla de puntos, ahora detrás de toda la ventana." },
    { from: "esmerilado", what: "El sidebar y los menús son vidrio mate: los puntos se vuelven un tinte de color." },
    { from: "instrumento", what: "Los estados se distinguen también por la forma, y el ámbar es solo para lo que te espera." },
  ],
  thesis:
    "Junta las dos cosas que más te gustaron, textura y vidrio, haciendo que se necesiten. El vidrio esmerilado solo luce si hay algo detrás, y la trama solo molesta si está nítida detrás del texto. Al ponerla debajo del vidrio, los puntos se funden en color. En el inicio ves el paisaje completo. Al abrir un chat aparece una hoja sólida y el paisaje queda en los bordes.",
  levers: [
    { name: "Nítido o fundido, según el momento", what: "En el inicio el centro no tiene hoja y se ve la imagen. En el chat hay una hoja opaca y el paisaje se desenfoca 16 px: queda el color, se van los puntos.", why: "La primera pantalla se mira, el chat se lee. Son trabajos distintos y piden fondos distintos." },
    { name: "Vidrio con algo que mostrar", what: "Desenfoque de 26 px con saturación de 1.6 sobre la trama, y un tinte del 66 %.", why: "Sin saturación extra, el desenfoque deja todo gris. Con menos tinte, el texto del sidebar cambiaría de contraste según la nube que le toque." },
    { name: "Tres capas grandes de vidrio, no treinta", what: "Solo el sidebar, el panel y lo que flota. Las filas y los botones son planos.", why: "Cada capa de vidrio se recalcula cuando algo se mueve detrás. Pocas y grandes van fluidas." },
    { name: "Forma además de color", what: "Lo que te espera es un rombo ámbar, lo que falló un cuadrado rojo, lo nuevo un punto.", why: "Una de cada doce personas confunde rojo con verde o naranja. La forma no falla." },
  ],
  wins: ["La más vistosa al abrir la app, y sobria al trabajar", "Se personaliza sola: cambia el cuadro y cambia el ambiente entero", "En oscuro tiene mucha profundidad sin sombras fuertes"],
  risks: ["Dos tendencias juntas: es la que más rápido puede envejecer", "Vidrio más shader es la combinación más cara. Hay que medirla con un chat largo escribiendo", "En claro pierde fuerza: es un estilo de noche"],
  where: "El sidebar esmerilado sobre la trama puede usarse solo en la pantalla de inicio y dejar el resto en otro estilo.",
  refs: [
    { label: "Tu captura de Sessions: la imagen de puntos dentro de la app" },
    { label: "Tu captura de las nubes: tarjetas translúcidas sobre el cuadro" },
    { label: "macOS: panel de vidrio junto a documento opaco", url: "https://www.apple.com/macos/", shot: "glass/apple-macos.png" },
  ],
  variants: [{ key: "imagen", label: "Imagen", options: [{ id: "nubes", label: "Nubes" }, { id: "ocaso", label: "Ocaso" }, { id: "mar", label: "Mar" }] }],
  slots: { Backdrop, Working: trama.slots.Working, Quota: trama.slots.Quota },
  swatches: { light: ["#cfd8df", "#f4f4f1", "#ffffff", "#50697f", "#17191c"], dark: ["#0c0d0f", "#22303f", "#17191c", "#8fa9c2", "#f2f3f4"] },
} satisfies Direction;
