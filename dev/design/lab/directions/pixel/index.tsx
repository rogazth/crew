import { useEffect, useState, type CSSProperties } from "react";
import firs from "../../../art/firs.jpg";
import fleecy from "../../../art/fleecy.jpg";
import homer from "../../../art/homer.jpg";
import { loadPicture, rgb } from "../../gfx/dither";
import { Dither } from "../../gfx/Dither";
import type { Direction, SlotProps } from "../../types";
import { cells, FADE, GLASS_D, HEADS, ICONS, SAND, SIGNS, svgUrl } from "./art";
import "./pixel.css";

/** Paper and ink of the picture for each palette: light, then dark. */
const PRINT: Record<string, [string, string, string, string]> = {
  disquete: ["#ffffff", "#7f93ea", "#12163a", "#5468c4"],
  tinta: ["#ffffff", "#5c5c5c", "#161616", "#8d8d8d"],
  cartucho: ["#fffafb", "#e58ba0", "#220f28", "#94527f"],
  bolsillo: ["#f6f8ec", "#8ba264", "#161d10", "#66803f"],
};
/** The strip of each picture that is used, from the top (0) to the floor (1), and how light its middle greys are printed by day and by night: under 1, lighter. */
const PICS: Record<string, { src: string; floor: number; day: number; night: number }> = {
  abetos: { src: firs, floor: 0.97, day: 0.62, night: 1.1 },
  mar: { src: homer, floor: 0.82, day: 0.8, night: 1 },
  camino: { src: fleecy, floor: 0.92, day: 0.6, night: 1 },
};

/**
 * The picture rises from the floor of the sheet and dissolves into the paper. Everything is done on the picture before printing it:
 * its greys are stretched from end to end, because two inks cannot tell close ones apart, and the fade is painted in, so it is made of
 * cells too. A transparent mask on top would bring tones that a two colour print cannot have.
 */
function useFaded(id: string, dark: boolean) {
  const [pic, set] = useState<HTMLCanvasElement | null>(null);
  useEffect(() => {
    let on = true;
    const p = PICS[id];
    if (!p) return set(null);
    void loadPicture(p.src).then((img) => {
      if (!on) return;
      const w = 1170, h = 440, sh = (img.width * h) / w;
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(img, 0, img.height * p.floor - sh, img.width, sh, 0, 0, w, h);
      const px = g.getImageData(0, 0, w, h), d = px.data, count = new Uint32Array(256);
      for (let i = 0; i < d.length; i += 4) { const l = Math.round(d[i]! * 0.299 + d[i + 1]! * 0.587 + d[i + 2]! * 0.114); d[i] = l; count[l]!++; }
      const cut = (part: number) => { let n = w * h * part, k = 0; while (k < 255 && (n -= count[k]!) > 0) k++; return k; };
      const lo = cut(0.04), hi = cut(0.97);
      for (let i = 0; i < d.length; i += 4) {
        const l = Math.min(1, Math.max(0, (d[i]! - lo) / (hi - lo))) ** (dark ? p.night : p.day);
        // Night turns the sky off, not the light: the darkest cells stay empty in both themes.
        const y = Math.min(1, Math.max(0, (Math.floor(i / 4 / w) / h - 0.14) / 0.56)), clear = y * y * (3 - 2 * y);
        d[i] = d[i + 1] = d[i + 2] = 255 * (dark ? l * clear : 1 - (1 - l) * clear);
      }
      g.putImageData(px, 0, 0);
      set(c);
    });
    return () => { on = false; };
  }, [id, dark]);
  return pic;
}

function Canvas({ theme, view, variants, live }: SlotProps) {
  const dark = theme === "dark";
  const id = view === "start" ? (variants.cuadro ?? "abetos") : "";
  const pic = useFaded(id, dark);
  if (!id || !pic) return null;
  const [lp, li, dp, di] = PRINT[variants.paleta ?? "disquete"] ?? PRINT.disquete!;
  return <div className="px-pic"><Dither src={pic} live={live} pattern="bayer" cell={2} paper={rgb(dark ? dp : lp)} ink={rgb(dark ? di : li)} invert={!dark} contrast={1} saturation={0} focus={[0.5, 1]} /></div>;
}

const fade = svgUrl(FADE, 4, 120, 2);
const Backdrop = () => <i className="px-fade" style={{ maskImage: fade }} />;

/** Icons are drawn here and laid over lucide's: the same names, other drawings. */
const SHEET = [
  ...Object.entries(ICONS).map(([name, art]) => `[data-dir="pixel"] svg.lucide-${name}{mask-image:${svgUrl(cells(art), 16, 16)}}`),
  ...Object.entries(SIGNS).map(([name, art]) => `[data-dir="pixel"] .k-state[data-state="${name}"]>i{mask-image:${svgUrl(cells(art), 10, 10)}}`),
].join("\n");
const Defs = () => <style href="pixel-icons" precedence="medium">{SHEET}</style>;

const Working = ({ size = 14 }: { size?: number }) => {
  const k = Math.max(1, Math.floor(size / 14));
  return <svg className="px-glass" width={12 * k} height={14 * k} viewBox="0 0 12 14" shapeRendering="crispEdges" aria-hidden><path d={GLASS_D} />{SAND.map((d, i) => <path key={i} className="px-sand" style={{ "--i": i } as CSSProperties} d={d} />)}</svg>;
};

const box = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h-${w}z`;
const Face = ({ bot, size, busy }: { bot: string; size: number; busy?: boolean }) => {
  const h = HEADS[bot] ?? HEADS.Iris!;
  // Always whole px: 14 cells at 1, 2 or 4 px. In between, some cells would come out fatter than others.
  const px = 14 * Math.max(1, Math.round(size / 14));
  const w = h.wide ?? 1;
  const eyes = (dx: number) => h.eyes.map((x) => box(x + dx, h.y, w, h.tall)).join("");
  const [mx, my] = h.mouthAt;
  return (
    <svg className="px-face" width={px} height={px} viewBox="0 0 14 14" shapeRendering="crispEdges" role="img" aria-label={bot} data-busy={busy || undefined} style={{ "--late": `${(bot.charCodeAt(0) % 7) * -0.9}s` } as CSSProperties}>
      <g className="px-head">
        <path d={cells(h.art)} fill="var(--fi)" /><path d={cells(h.art, "o")} fill={h.o} /><path d={cells(h.art, "h")} fill={h.h} /><path d={cells(h.art, "w")} fill="var(--fw)" /><path className="px-lamp" d={cells(h.art, "a")} fill="var(--c1)" />
        <g fill="var(--fi)">
          <path className="px-open" d={eyes(0)} />
          <path className="px-shut" d={h.eyes.map((x, i) => box(x - (w === 1 && i === 0 ? 1 : 0), h.y + h.tall - 1, w === 1 ? 2 : w, 1)).join("")} />
          <path className="px-left" d={eyes(-1)} /><path className="px-right" d={eyes(1)} />
          <path className="px-mouth" transform={`translate(${mx} ${my})`} d={cells(h.mouth)} /><path className="px-talk" transform={`translate(${mx} ${my})`} d={cells(h.talk)} />
        </g>
      </g>
    </svg>
  );
};

/** A battery of four bars, 25 % each. The last one changes colour. */
const Quota = ({ left, label }: { left: number; label: string }) => {
  const bars = Math.max(1, Math.round(left * 4));
  return (
    <svg className="px-battery" width="24" height="14" viewBox="0 0 12 7" shapeRendering="crispEdges" role="img" aria-label={`${label}, ${Math.round(left * 100)}% left`} data-low={left < 0.15 || undefined}>
      <path d="M1 0h9v1h-9zM1 6h9v1h-9zM0 1h1v5h-1zM10 1h1v1h1v3h-1v1h-1z" />
      <path className="px-charge" d={Array.from({ length: bars }, (_, i) => box(2 + i * 2, 2, 1, 3)).join("")} />
    </svg>
  );
};

export default {
  id: "pixel",
  name: "Píxel",
  term: "pixel art UI, bitmap, 1-bit, retro desktop",
  line: "Un escritorio de los ochenta con la comodidad de hoy. Tus bots tienen cara, y se les nota cuando trabajan.",
  native: "light",
  layout: "inset",
  thesis:
    "Con pocos píxeles hay que decidir cada uno, y de ahí sale el encanto. Las caras de los bots son dibujos de 14 por 14 puntos hechos a mano: parpadean, leen de lado a lado cuando trabajan. Alrededor, todo sigue la misma cuadrícula: bordes de 2 px, esquinas en escalera, íconos y títulos de mapa de bits. Lo único que no es de píxeles es lo que se lee, porque se lee ocho horas al día.",
  levers: [
    { name: "Dos tamaños de píxel y ninguno más", what: "El grande mide 2 px: bordes, esquinas, títulos, caras, tramas. El chico mide 1 px: íconos y etiquetas de 11 px. Un dibujo solo crece al doble o al cuádruple.", why: "Es lo que separa el pixel art de una imagen pixelada. Si conviven cuadros de 2, de 3 y de 2.7, el ojo lo nota como error aunque no sepa decir por qué." },
    { name: "La esquina es una escalera", what: "Tres escalones de 2 px en ventanas y dialogs, dos en el campo y las tarjetas, uno en los botones. Está hecha con sombras sin desenfoque, una por escalón, así que no se ve borrosa ni recorta el foco.", why: "Un border-radius dibuja curvas suaves, justo lo que esta estética no puede tener. Y como más escalones equivalen a más radio, se conserva la regla de que lo de afuera es más redondo." },
    { name: "La letra de píxeles tiene su lugar", what: "Departure Mono solo a 11, 22 y 44 px, en títulos, horas y etiquetas cortas. El resto es Onest a 14.", why: "Esa letra se dibujó en una cuadrícula de 11. A 14 px sus bordes caen entre dos píxeles y se ven sucios. En un párrafo, además, cansa: por eso ahí no aparece." },
    { name: "Pocos colores de verdad", what: "Cada paleta tiene tinta, papel, escritorio y tres colores. El cuadro del inicio usa solo dos, y los tonos del medio salen de la trama.", why: "Los equipos viejos tenían 4 o 16 colores y sus artistas elegían con mucho cuidado. Con colores sin límite, lo que queda es un juego de celular." },
    { name: "La selección se invierte", what: "La fila elegida cambia tinta por papel: fondo oscuro, letra clara. Las líneas junto a los tabs son la barra de título de los primeros Macintosh.", why: "Invertir era la única forma de resaltar con un solo color. Sigue siendo la más clara, y no gasta ninguno de los colores que avisan algo." },
    { name: "El movimiento va a saltos", what: "Parpadeos, reloj de arena y miradas cambian de cuadro sin nada en medio, a unos 3 por segundo. Los botones bajan 2 px al presionarlos.", why: "Un dibujo de píxeles que se desliza suave deja de estar en la cuadrícula. A saltos se siente propio y además casi no consume." },
  ],
  wins: ["Las caras hacen que un bot se sienta alguien, y dicen de reojo si está ocupado", "Cuesta confundirla con otra app: se reconoce en un botón", "Muy liviana: dibujos en vectores, sombras sin blur y una imagen fija", "Contraste alto casi gratis, porque nace de tinta sobre papel"],
  risks: ["Tiene mucha personalidad. Lo que encanta el primer día puede pesar al tercer mes, sobre todo a quien nunca usó esos equipos", "Puede leerse como juguete justo cuando pides permiso para publicar algo serio", "Con escalas de pantalla de 125 % o 150 % los píxeles dejan de ser enteros y salen desparejos", "Cada ícono, cara y expresión nueva se dibuja a mano. Una cara mal hecha se nota más que un ícono mal elegido", "El tramado llega a muchas webs este año. Aquí se queda en el inicio y en el escritorio"],
  where: "Las caras de los bots sirven en cualquier estilo, incluso en uno muy sobrio: serían lo único con píxeles. También el reloj de arena.",
  refs: [
    { label: "Susan Kare: los íconos y letras del primer Macintosh, dibujados en papel cuadriculado", url: "https://kare.com" },
    { label: "Departure Mono: una letra de píxeles hecha hoy, con licencia libre", url: "https://departuremono.com" },
    { label: "8bitcn: controles en 8 bits. Aquí el borde mide un tercio y la letra de lectura es normal", url: "https://www.8bitcn.com", shot: "other/8bitcn.png" },
    { label: "Albert Bierstadt, Fir Trees and Storm Clouds: el cuadro del inicio, de dominio público" },
  ],
  variants: [
    { key: "paleta", label: "Paleta", options: [{ id: "disquete", label: "Disquete" }, { id: "tinta", label: "Una tinta" }, { id: "cartucho", label: "Cartucho" }, { id: "bolsillo", label: "Bolsillo" }] },
    { key: "cuadro", label: "Cuadro", options: [{ id: "abetos", label: "Abetos" }, { id: "mar", label: "Mar" }, { id: "camino", label: "Camino" }, { id: "ninguno", label: "Ninguno" }] },
  ],
  slots: { Backdrop, Canvas, Defs, Working, Face, Quota },
  swatches: { light: ["#c7d2fb", "#ffffff", "#1a2048", "#ff8f4a", "#7f93ea", "#ffd45c"], dark: ["#1f2757", "#12163a", "#eceffe", "#ff9d5c", "#8fa2f5", "#ffd97a"] },
} satisfies Direction;
