import type { CSSProperties } from "react";
import firs from "../../../art/firs.jpg";
import homer from "../../../art/homer.jpg";
import pink from "../../../art/pink.jpg";
import winter from "../../../art/winter.jpg";
import { rgb, type DitherOptions, type Pattern } from "../../gfx/dither";
import { Dither } from "../../gfx/Dither";
import type { Direction, SlotProps } from "../../types";
import "./trama.css";

const PICS: Record<string, { src: string; look: Partial<DitherOptions> }> = {
  nubes: { src: firs, look: { focus: [0.5, 0.05], zoom: 1.12, contrast: 1.45, brightness: 0.1, saturation: 1.25 } },
  ocaso: { src: winter, look: { focus: [0.5, 0.12], zoom: 1.1, contrast: 1.35, brightness: 0.06, saturation: 1.35 } },
  mar: { src: homer, look: { focus: [0.5, 0.3], zoom: 1.1, contrast: 1.4, brightness: 0.04, saturation: 1.1 } },
  rosa: { src: pink, look: { focus: [0.5, 0.22], zoom: 1, contrast: 1.15, brightness: 0, saturation: 1.05 } },
};
const CELL: Record<string, number> = { malla: 3, bayer: 3, puntos: 6, lineas: 5, ascii: 9 };

/** Only on the first screen: the texture is a place to arrive to, never something behind what you read. */
function Canvas({ theme, view, variants, live }: SlotProps) {
  if (view !== "start") return null;
  const p = PICS[variants.imagen ?? "nubes"]!;
  const pattern = (variants.trama ?? "malla") as Pattern;
  const dark = theme === "dark";
  return <Dither className="trama-pic" src={p.src} live={live} {...p.look} {...(dark ? {} : { brightness: (p.look.brightness ?? 0) + 0.12, saturation: 1.5 })} pattern={pattern} cell={CELL[pattern] ?? 3} levels={5} paper={rgb(dark ? "#141415" : "#fbfaf7")} invert={!dark && pattern !== "bayer"} drift={10} />;
}

/** The order in which a 4 by 4 Bayer grid lights up: the texture itself says "working". */
const ORDER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const Working = ({ size = 14 }: { size?: number }) => <span className="trama-work" style={{ "--s": `${size}px` } as CSSProperties}>{ORDER.map((o, i) => <i key={i} style={{ "--o": o } as CSSProperties} />)}</span>;
/** Five by two cells: what is lit is what is left. */
const Quota = ({ left, label }: { left: number; label: string }) => <span className="trama-quota" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined}>{Array.from({ length: 10 }, (_, i) => <i key={i} data-on={(Math.floor(i / 2) * 2 + (i % 2)) / 10 < left || undefined} />)}</span>;

export default {
  id: "trama",
  name: "Trama",
  term: "dithering, ordered dither, halftone, 1-bit texture",
  line: "Un paisaje impreso con puntos te recibe al empezar. Cuando trabajas, desaparece y queda una app sobria.",
  native: "dark",
  layout: "inset",
  thesis:
    "Lo de los puntitos que no sabías nombrar se llama dithering: pintar con pocos colores repartiendo píxeles. Aquí la imagen es un cuadro del siglo XIX pasado por esa trama. La regla importante es dónde va: solo en la pantalla de inicio, que se mira un segundo. En el chat no hay textura detrás de las palabras. En cambio la trama pasa a ser información: así se dibujan el trabajo en curso y la cuota.",
  levers: [
    { name: "La textura tiene un lugar", what: "Ocupa la parte de arriba del inicio y se funde en el color de la hoja antes de llegar al campo.", why: "Detrás de texto, una trama le roba contraste a cada letra. En X varios diseñadores ya la llaman el nuevo cliché justo por usarla en todo." },
    { name: "Imagen con historia", what: "Cuadros de dominio público (Bierstadt, Inness, Homer, Cross), no un degradado generado.", why: "Un cuadro trae composición y luz reales. El mismo efecto sobre un degradado se ve a plantilla." },
    { name: "La trama como dato", what: "El indicador de trabajo enciende celdas en el mismo orden que usa la trama, y la cuota son diez celdas.", why: "Un estilo se siente propio cuando su idea aparece en lo pequeño y con sentido, no solo de fondo." },
    { name: "Marco casi negro, sin adornos", what: "Todo lo demás es plano, sin sombras, con bordes de una línea.", why: "La imagen ya es rica. Si los controles también lo fueran, no habría dónde descansar." },
  ],
  wins: ["Muy reconocible: se recuerda después de una sola vista", "El costo es casi cero al trabajar, porque la textura solo existe en el inicio", "Personalizable: la persona puede poner su propia foto y seguirá viéndose de Crew"],
  risks: ["Es la tendencia más vista de 2026. Si se usa como fondo de todo, envejece rápido", "Animada titila y cansa: por eso se mueve muy lento y se detiene si pides menos movimiento", "En pantallas de baja densidad los puntos se ven más gruesos"],
  where: "La imagen del inicio y el indicador de trabajo se pueden llevar a cualquier otro estilo tal cual.",
  refs: [
    { label: "Tu captura de Sessions: imagen dentro de la hoja, marco sobrio" },
    { label: "Tu captura de las nubes: la trama como cuadro, no como ruido" },
    { label: "Paper Shaders: tramas listas y con licencia libre", url: "https://shaders.paper.design/", shot: "dither/paper-shaders-image-dithering.png" },
    { label: "Claude Cowork: puntos que respiran mientras trabaja", shot: "dither/claude-cowork-dot-halftone.png" },
  ],
  variants: [
    { key: "imagen", label: "Imagen", options: [{ id: "nubes", label: "Nubes" }, { id: "ocaso", label: "Ocaso" }, { id: "mar", label: "Mar" }, { id: "rosa", label: "Rosa" }] },
    { key: "trama", label: "Trama", options: [{ id: "malla", label: "Malla" }, { id: "puntos", label: "Puntos" }, { id: "lineas", label: "Líneas" }, { id: "ascii", label: "ASCII" }, { id: "bayer", label: "Póster" }] },
  ],
  slots: { Canvas, Working, Quota },
  swatches: { light: ["#eeedea", "#fbfaf7", "#ffffff", "#5f7f97", "#1b1b1c"], dark: ["#0b0b0c", "#141415", "#1e1e20", "#7f97ad", "#f1f0ed"] },
} satisfies Direction;
